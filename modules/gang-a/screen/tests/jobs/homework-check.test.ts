/**
 * Was the homework done? (R14 to R17, R5, R6, R7, R89 of jobs.md, plus review of 366).
 * Tested through the real `Jobs` of the service and `memoryStore()` with the invented class, as well as the screen bench.
 */
import { afterAll, expect, test } from "bun:test";
import { HOMEWORK, PUPILS, SEED_TIME, TEACHER, TODAY } from "../../../contract/invented/class.ts";
import { scratch, sweep } from "../../../contract/job/scratch.ts";
import { storeRef as ref } from "../../../contract/keys.ts";
import { jobAnswer, jobAsk } from "../../../contract/messages/api.ts";
import { press as pressSchema, type Press } from "../../../contract/messages/press.ts";
import { EFFECT_RULES } from "../../../contract/effect/rules.ts";
import { NOTHING_READ } from "../../../contract/invented/play.ts";
import { HOMEWORK_GRADES, partsOf, rulesToRegister, shareDone } from "../../../contract/rules/propose.ts";
import { memoryStore } from "../../../contract/schema/try/rules.ts";
import { answerTo, fromPress, whatStandsThere } from "../../../contract/store/from-press.ts";
import type { MemoryStore } from "../../../contract/store/memory.ts";
import { WORDS } from "../../../contract/words.ts";
import { Jobs, nobodyAnswers } from "../../../service/jobs.ts";
import type { Store } from "../../../service/store.ts";
import homeworkFace from "../../jobs/homework-check.ts";
import homeworkKind from "../../../contract/job/kinds/homework-check.ts";
import { pupilsOf, rowsById } from "../../model.ts";
import { asideBar } from "../../views/head.ts";
import { outcome, toTell } from "../../views/outcome.ts";
import { tagOf } from "../../views/lane.ts";
import type { BoardRow } from "../../../contract/schema/functions.ts";
import { all, bench, text, until, wait, type Bench, type Tool } from "./open.ts";

afterAll(sweep);

const VEGA = PUPILS.vega.key, ALTAIR = PUPILS.altair.key;
const H_VEGA = HOMEWORK.vega, H_ALTAIR = HOMEWORK.altair;
const RULE = "all_done_a@1";
const MULTI_TEXT = "- 2027-01-11까지\nPrime factors, step 1, 3문항\nCommon divisors, step 1, 2문항\nCommon divisors, step 1, 2문항";

let seq = 0;
function makeService(store: MemoryStore = memoryStore()) {
  // Register proposing rules at start, just as service/service.ts does before the first press.
  const reg = rulesToRegister((name) => {
    const r = store.get("proposing_rule", name);
    return r ? { version: String(r.props["version"]) } : null;
  });
  if (reg.length) {
    const res = store.batch({ request_id: `rules-${++seq}`, actions: reg.map((a, i) => ({ ...a, request_id: String(i + 1) })) }, SEED_TIME);
    if (!res.ok) throw new Error(`rules failed: ${res.failed.join(",") || res.code}`);
  }
  const wrappedStore: Store = {
    get: (t, k) => Promise.resolve(store.get(t, k)),
    fn: (name, args) => Promise.resolve(store.fn(name, args)),
    was: (t, k, r) => Promise.resolve(store.was(t, k, r)),
    any: (t) => Promise.resolve(store.keys(t).length > 0),
    naming: () => Promise.resolve([]),
    batch: (b) => Promise.resolve(store.batch(b, "2027-01-11T09:30:00Z")),
    applied: () => Promise.resolve(false),
    lastSeq: () => Promise.resolve(0),
  };
  const jobs = new Jobs({
    store: wrappedStore,
    ops: nobodyAnswers,
    now: () => Date.parse("2027-01-11T09:30:00Z"),
    dir: scratch("hw-test"),
  });
  const ask = async (input: Record<string, unknown>, edits: Record<string, unknown> = {}, size: "pc" | "phone" = "pc") => {
    const raw = await jobs.view("homework_check", jobAsk.parse({ input, edits, size }), TEACHER);
    if (!raw) throw new Error("homework_check missing");
    return jobAnswer.parse(raw);
  };
  const send = (p: Record<string, unknown>, sees: readonly string[] = []) => {
    const saw = Object.fromEntries(sees.map((id) => [id, store.get(id.slice(0, id.indexOf(":")), id.slice(id.indexOf(":") + 1))?.revision ?? ""]));
    const parsed = pressSchema.parse({ tap: `tap-hw-t-${++seq}`, at: "2027-01-11T09:30:00Z", device: "pc", saw, ...p });
    const made = fromPress(parsed, {
      teacher: TEACHER, now: "2027-01-11T09:30:00Z", find: (t, k) => store.get(t, k),
      ...NOTHING_READ, ask: (fn, args) => store.fn(fn, args), ruleOf: (k) => EFFECT_RULES[k as keyof typeof EFFECT_RULES], draft: () => null,
    });
    if (!made.ok) return { is: "refused" as const, code: made.code };
    return answerTo(parsed.tap, store.batch(made.batch, "2027-01-11T09:30:00Z"), ++seq);
  };
  const setHw = (key: string, student: string, more: { text: string; units: string[]; item_count: number; free_days: number; given_on?: string; due_on?: string }) => {
    const a = store.batch({
      request_id: `seed-hw-${++seq}`,
      actions: [{
        request_id: "1",
        action_type: "set_homework",
        parameters: {
          this: ref("lesson_decision", `d-hw-test-${seq}`),
          teacher: ref("teacher", TEACHER),
          proposal_by: "nobody",
          seen: [],
          options: ["hw"],
          choice: "hw",
          blind: false,
          on_paper_first: false,
          device: "pc",
          tapped_at: SEED_TIME,
          expected: "all done",
          check_on: more.due_on ?? TODAY,
          homework: ref("homework", key),
          student: ref("student", student),
          given_on: more.given_on ?? "2027-01-05",
          due_on: more.due_on ?? TODAY,
          text: more.text,
          units: more.units.map((u) => ref("book_unit", u)),
          item_count: more.item_count,
          free_days: more.free_days,
        },
      }],
    }, SEED_TIME);
    if (!a.ok) throw new Error(`setHw failed: ${a.failed.join(",") || a.code}`);
  };
  return { store, jobs, ask, send, setHw };
}

/** Opens the drawer backed by the real `Jobs` service so every read/content/saw matches production. */
async function openWithService(
  s: ReturnType<typeof makeService>,
  student: string,
  homework: string,
  o: { offer?: { hidden?: boolean; stopped?: boolean } | null; size?: "pc" | "phone"; lang?: "en" | "ko" } = {},
): Promise<Bench & { t: Tool; byPress: (id: string) => boolean }> {
  const b = await bench({ faces: [homeworkFace], kinds: [homeworkKind], size: o.size ?? "pc" });
  b.desk.settings.language = o.lang ?? "en";
  // Serve drafts from the real `Jobs` service and `memoryStore()`.
  b.page.job = async (kind, ask) => {
    const answer = await s.ask(ask?.input ?? {}, ask?.edits ?? {}, ask?.size ?? "pc");
    return { view: answer.view, example: false, answer };
  };
  // Route presses into the real `memoryStore()` so checks, corrections, and drift behave identically to production.
  const origAnswer = b.page.answer.bind(b.page);
  b.page.answer = (p: Press) => {
    b.sent.push(pressSchema.parse(p));
    if (p.do === "check_homework" || p.do === "uncheck_homework" || p.do === "not_here" || p.do === "start_rule") {
      const ctx = {
        teacher: TEACHER, now: "2027-01-11T09:30:00Z", find: (t: string, k: string) => s.store.get(t, k),
        ...NOTHING_READ, ask: (fn: string, args: Readonly<Record<string, unknown>>) => s.store.fn(fn, args), ruleOf: (k: string) => EFFECT_RULES[k as keyof typeof EFFECT_RULES], draft: () => null,
      };
      const made = fromPress(p, ctx);
      if (!made.ok) return { is: "refused", tap: p.tap, code: made.code };
      const res = s.store.batch(made.batch, "2027-01-11T09:30:00Z");
      const a = answerTo(p.tap, res, ++seq, [], undefined, made.note);
      return a.is === "question" ? answerTo(p.tap, res, seq, whatStandsThere(p, ctx, null)) : a;
    }
    return origAnswer(p);
  };
  if (o.offer !== null) {
    if (o.offer?.stopped) {
      b.page.jobs.beside.rules_stopped = [{ rule: "all_done_a", revision: "r1", version: "1", fault: "wrong_done", at: SEED_TIME }];
    } else {
      b.page.jobs.beside.proposals = [{ object: `homework:${homework}`, rule: RULE, value: { all_done: true, grade: "4" }, reason: "all_done_a", hidden: o.offer?.hidden ?? false }];
    }
    b.page.jobs.tellBeside();
    await wait();
  }
  const t = await b.tool(student, { student, homework, day: TODAY });
  await until(() => t.job.ready, "draft ready");
  const byPress = (id: string): boolean => t.drawn().some((n) => n.props["data-press"] === id);
  return { ...b, t, byPress };
}

/** What the store holds, as the red imprint says it; "" while nothing of his is stored. */
const imprint = (b: { t: Tool }): string => { const x = b.t.drawn().find((n) => String(n.props.class ?? "").includes("hw-seal")); return x ? text(all(x).find((n) => n.tag === "b")).trim() : ""; };

test("Q14 deadline line is the head and never a tab; equal lines stay separate tabs; items, free days, open today, and tab share show", async () => {
  const s = makeService();
  s.setHw("h-multi", VEGA, { text: MULTI_TEXT, units: ["ZZ01|11|1", "ZZ01|12|1"], item_count: 7, free_days: 4, due_on: "2027-01-12" });
  const a = await s.ask({ student: VEGA, homework: "h-multi", day: TODAY });
  const expected = partsOf(MULTI_TEXT);
  expect(expected.due).toBe("2027-01-11");
  expect(expected.parts).toHaveLength(3);
  expect(a.content).toMatchObject({
    due: "2027-01-11",
    item_count: 7,
    free_days: 4,
    open_today: 1, // Vega has 1 non-early open item (lms:910000000002|2)
    done_percent: 100,
    tabs: [
      { index: 0, text: "Prime factors, step 1, 3문항", torn: false },
      { index: 1, text: "Common divisors, step 1, 2문항", torn: false },
      { index: 2, text: "Common divisors, step 1, 2문항", torn: false },
    ],
  });
  // Tear only the first of the two equal lines: share is 2/3 = 67%, NOT counted against item_count (7).
  const oneTorn = await s.ask({ student: VEGA, homework: "h-multi", day: TODAY }, { torn: [1] });
  expect(oneTorn.content["done_percent"]).toBe(shareDone(3, 1));
  expect(oneTorn.content["not_done"]).toEqual(["Common divisors, step 1, 2문항"]);
  expect((oneTorn.content["tabs"] as { torn: boolean }[]).map((x) => x.torn)).toEqual([false, true, false]);

  const b = await openWithService(s, VEGA, "h-multi");
  const drawnTabs = b.t.drawn().filter((n) => /^tab:\d+$/.test(String(n.props["data-press"])));
  expect(drawnTabs).toHaveLength(3);
  expect(b.t.says()).toContain("2027-01-11");
  expect(b.t.says()).not.toContain("2027-01-11까지"); // deadline is head, not a tab
  expect(b.t.says()).toContain("7 items");
  expect(b.t.says()).toContain("4 free days");
  expect(b.t.says()).toContain("1 open today");
  // Before tearing a tab, pressing All done, or opening a standing check: no tab says Included and no share stands there.
  expect(b.t.says()).not.toContain("Included");
  expect(b.t.says()).not.toContain("Tabs done:");
  // No raw keys or codes on screen.
  for (const leak of ["h-multi", VEGA, "ZZ01|11|1", "ZZ01|12|1", "all_done_a@1"]) {
    expect(b.t.says()).not.toContain(leak);
  }
  b.desk.close();
});

test("Q14 review 366: an excused homework opened again says excused and its reason, and shows NO share", async () => {
  const s = makeService();
  expect(s.send({ do: "not_here", student: VEGA, day: TODAY, here: false, reason: "ill", homework: H_VEGA }, [`lesson_record:${VEGA}|${TODAY}`, `homework:${H_VEGA}`]).is).toBe("kept");
  const a = await s.ask({ student: VEGA, homework: H_VEGA, day: TODAY });
  expect(a.content["absent_reason"]).toBe("ill");
  expect(a.content["grade"]).toBeUndefined();
  expect(a.content["not_done"]).toEqual([]);
  expect(a.content["done_percent"]).toBe(-1);
  // Plain view must NOT show any meter block (never "100 / 100" or "0 / 100").
  expect(a.view.pages.flatMap((p) => p.blocks).some((x) => x.is === "meter")).toBe(false);

  const b = await openWithService(s, VEGA, H_VEGA, { offer: null });
  expect(b.t.says()).toContain("Excused");
  expect(b.t.says()).toContain("Ill");
  expect(b.t.says()).toContain("Absent, so this homework is not checked. If the pupil comes after all, press Here.");
  expect(b.t.says()).not.toContain("100");
  expect(b.t.says()).not.toContain("%");
  expect(b.byPress("hw:all-done")).toBe(false);
  for (const [code] of HOMEWORK_GRADES) expect(b.byPress(`grade:${code}`)).toBe(false);
  expect(b.t.drawn().some((n) => String(n.props.class).includes("meter"))).toBe(false);
  // Korean as well.
  b.desk.settings.language = "ko";
  expect(b.t.says()).toContain("인정 결석");
  expect(b.t.says()).toContain("아픔");
  expect(b.t.says()).toContain("결석이라 이 숙제는 검사하지 않습니다. 늦게라도 왔으면 '출석'을 누르세요.");
  b.desk.close();
});

test("round 10: what the code thinks is neither lit nor named before his press, whether the service hides it or not, and all done stays one press", async () => {
  for (const hidden of [true, false]) {
    const s = makeService();
    const b = await openWithService(s, VEGA, H_VEGA, { offer: { hidden } });
    const same = (): void => {
      expect(b.byPress("hw:all-done")).toBe(false);
      expect(new Set(["1", "2", "3", "4", "5"].map((c) => String(b.t.drawn().find((n) => n.props["data-press"] === `grade:${c}`)!.props.class)))).toEqual(new Set(["hw-stamp"]));
      for (const c of HOMEWORK_GRADES.map(([code]) => code)) expect(b.t.drawn().find((n) => n.props["data-press"] === `grade:${c}`)!.props["aria-label"]).toBeUndefined();
      for (const never of ["All done", "all done", "Proposed", "my proposal", "guessed"]) expect(b.t.says()).not.toContain(never);
    };
    same();
    // Foot has no "Keep the check" button; one way to keep.
    expect(b.byPress("does:keep_check")).toBe(false);
    expect(homeworkFace.presses).toBeUndefined();
    expect(b.t.press("grade:4")).toBe("");
    // As the code had thought: not a word of it.
    expect(b.t.says()).not.toContain("guessed");
    expect(b.desk.why).toBeNull();
    b.desk.flushMoments();
    await until(() => b.sent.length === 1);
    expect(b.sent[0]).toMatchObject({ do: "check_homework", homework: H_VEGA, all_done: true, not_done: [], done_percent: 100, grade: "4", rule: RULE, proposed: { all_done: true, grade: "4" }, blind: true });
    expect(s.store.get("homework", H_VEGA)?.props).toMatchObject({ state: "checked", grade: "4", done_percent: 100 });
    b.desk.close();
  }
});

test("round 10: his grade is another one than the code had thought: one quiet word after the press, no question, and it is gone when he takes the grade back", async () => {
  const s = makeService();
  const b = await openWithService(s, VEGA, H_VEGA, { offer: { hidden: true } });
  expect(b.t.press("grade:3")).toBe("");
  expect(b.t.says()).toContain("The code had guessed All done · A");
  expect(b.desk.why).toBeNull();
  // Not pressed any more: nothing is named beside the open rack.
  b.t.press("hw:take-back");
  expect(b.t.says()).not.toContain("guessed");
  // He has read it by now, so the next grade is no blind one.
  expect(b.t.press("grade:3")).toBe("");
  b.desk.flushMoments();
  await until(() => b.sent.length === 1);
  expect(b.sent[0]).toMatchObject({ do: "check_homework", all_done: true, grade: "3", rule: RULE, proposed: { all_done: true, grade: "4" }, blind: false });
  b.desk.close();

  const s2 = makeService(), c = await openWithService(s2, VEGA, H_VEGA, { offer: { hidden: true }, lang: "ko" });
  c.t.press("grade:3");
  c.desk.flushMoments();
  await until(() => c.sent.length === 1);
  expect(c.sent[0]).toMatchObject({ grade: "3", blind: true });
  expect(c.t.says()).toContain("코드 짐작은 모두 해 옴 · A");
  c.desk.close();
});

test("Q15 stopped rule proposes nothing and offers Start again", async () => {
  const s = makeService();
  const b = await openWithService(s, VEGA, H_VEGA, { offer: { stopped: true } });
  expect(b.byPress("hw:all-done")).toBe(false);
  expect(b.t.says()).not.toContain("· A");
  expect(b.t.drawn().some((n) => String(n.props.class).split(" ").includes("lit"))).toBe(false);
  expect(b.t.says()).toContain("This rule stopped");
  expect(b.byPress("hw:start-rule")).toBe(true);
  expect(b.t.press("hw:start-rule")).toBe("");
  await until(() => b.sent.length === 1);
  expect(b.sent[0]).toMatchObject({ do: "start_rule", rule: "all_done_a" });
  b.desk.close();
});

test("Q15 tearing two tabs (and putting one back) then pressing a grade: 3 presses, share counted by tabs, no grade lit", async () => {
  const s = makeService();
  s.setHw("h-tabs", VEGA, { text: MULTI_TEXT, units: [], item_count: 8, free_days: 4, due_on: "2027-01-12" });
  const b = await openWithService(s, VEGA, "h-tabs", { offer: { hidden: false } });
  // Tear tab 0, tear tab 1, put tab 0 back, tear tab 2 -> tabs 1 and 2 are torn (equal lines!).
  b.t.press("tab:0");
  b.t.press("tab:1");
  b.t.press("tab:0");
  b.t.press("tab:2");
  expect(b.t.says()).toContain(`Tabs done: ${shareDone(3, 2)} %`); // 33 %, NOT 75 % (which item_count=8 would give)
  expect(b.t.says()).toContain("Included");
  // Share stands beside the grade keys in the rack.
  const gradeRow = b.t.drawn().find((n) => String(n.props.class).includes("hw-rack"));
  expect(gradeRow).toBeDefined();
  expect(text(gradeRow).replace(/\s+/g, " ")).toContain(`Tabs done: ${shareDone(3, 2)} %`);
  // Once any tab is torn, "All done · A" is no longer lit.
  expect(b.byPress("hw:all-done")).toBe(false);
  expect(b.t.drawn().some((n) => String(n.props.class).split(" ").includes("lit"))).toBe(false);
  for (const [code] of HOMEWORK_GRADES) {
    const g = b.t.drawn().find((n) => n.props["data-press"] === `grade:${code}`)!;
    expect(String(g.props.class)).not.toContain("lit");
  }
  b.t.press("grade:2");
  b.desk.flushMoments();
  await until(() => b.sent.length === 1);
  expect(b.sent[0]).toMatchObject({
    do: "check_homework",
    homework: "h-tabs",
    all_done: false,
    not_done: ["Common divisors, step 1, 2문항", "Common divisors, step 1, 2문항"],
    done_percent: shareDone(3, 2),
    grade: "2",
    rule: RULE,
    proposed: { all_done: true, grade: "4" },
    blind: true,
  });
  b.desk.close();
});

test("Q15 already checked homework requires R7 correction and refuses correction_missing; second device gives a question", async () => {
  const s = makeService();
  expect(s.send({ do: "check_homework", homework: H_VEGA, all_done: true, not_done: [], done_percent: 100, grade: "4", blind: false }, [`homework:${H_VEGA}`]).is).toBe("kept");
  // Draft stops with correction_missing when checked; foot has no main button; with a draft, fromPress refuses correction_missing.
  const draft = await s.ask({ student: VEGA, homework: H_VEGA, day: TODAY });
  expect(draft.view.presses).toEqual([]);
  expect(draft.code).toBeUndefined();
  const hwObj = s.store.get("homework", H_VEGA)!;
  const parsedNoCorr = pressSchema.parse({ tap: `tap-hw-nocorr-${++seq}`, at: "2027-01-11T09:30:00Z", device: "pc", saw: { [`homework:${H_VEGA}`]: hwObj.revision }, do: "check_homework", homework: H_VEGA, all_done: true, not_done: [], done_percent: 100, grade: "3", blind: false });
  const supplied = await s.jobs.draft(parsedNoCorr);
  expect(supplied).toBeNull();
  const withRealJobs = fromPress(parsedNoCorr, {
    teacher: TEACHER, now: "2027-01-11T09:30:00Z", find: (t, k) => s.store.get(t, k),
    ...NOTHING_READ, ask: (fn, args) => s.store.fn(fn, args), ruleOf: (k) => EFFECT_RULES[k as keyof typeof EFFECT_RULES],
    draft: () => supplied,
  });
  expect(withRealJobs.ok).toBe(true);
  if (withRealJobs.ok) {
    expect(answerTo(parsedNoCorr.tap, s.store.batch(withRealJobs.batch, "2027-01-11T09:30:00Z"), ++seq)).toMatchObject({ is: "question", code: "judged_since" });
  }
  // Without a draft, the store's chained check refuses an unchained write over a checked homework as judged_since.
  const noCorr = s.send({ do: "check_homework", homework: H_VEGA, all_done: true, not_done: [], done_percent: 100, grade: "3", blind: false }, [`homework:${H_VEGA}`]);
  expect(noCorr).toMatchObject({ is: "question", code: "judged_since" });

  const b = await openWithService(s, VEGA, H_VEGA, { offer: null });
  expect(imprint(b)).toBe("A");
  // Pressing a grade opens the correction slip above the foot and holds the press until answered.
  b.t.press("grade:3");
  expect(b.sent).toHaveLength(0);
  expect(b.byPress("why:typo")).toBe(true);
  expect(b.byPress("why:new_fact")).toBe(true);
  expect(b.byPress("why:changed_mind")).toBe(true);
  b.t.press("why:changed_mind");
  b.desk.flushMoments();
  await until(() => b.sent.length === 1);
  expect(b.sent[0]).toMatchObject({ do: "check_homework", homework: H_VEGA, grade: "3", correction: "changed_mind" });
  expect(s.store.get("homework", H_VEGA)?.props["grade"]).toBe("3");
  b.desk.close();

  // Second device checks it between draw and press -> question, never overwrite; Take mine asks correction reason.
  const s2 = makeService();
  const c = await openWithService(s2, VEGA, H_VEGA, { offer: { hidden: false } });
  s2.send({ do: "check_homework", homework: H_VEGA, all_done: true, not_done: [], done_percent: 100, grade: "5", blind: false }, [`homework:${H_VEGA}`]);
  c.t.press("grade:4");
  c.desk.flushMoments();
  await until(() => c.t.stand().is === "changed");
  expect(s2.store.get("homework", H_VEGA)?.props["grade"]).toBe("5");
  c.t.job.settle("take_mine");
  await wait(20);
  expect(c.sent).toHaveLength(1);
  expect(c.desk.why?.is).toBe("correction");
  expect(c.t.press("why:new_fact")).toBe("");
  c.desk.flushMoments();
  await until(() => c.t.stand().is === "kept");
  expect(s2.store.get("homework", H_VEGA)?.props).toMatchObject({ state: "checked", grade: "4", not_done: [], done_percent: 100 });
  const cKey = String((s2.store.get("homework", H_VEGA)?.props["check"] as { native_key: string }).native_key);
  expect(s2.store.get("homework_check", cKey)?.props).toMatchObject({ grade: "4", not_done: [], done_percent: 100, correction: "new_fact" });
  c.desk.close();
});

test("Q16 excused by not_here opens with its reason in his language; Here gives it back without losing anything", async () => {
  const s = makeService();
  const cases = [["ill", "Ill", "아픔", "2027-01-02"], ["said_today", "Said today", "당일 연락", "2027-01-03"], ["other", "Other", "기타", "2027-01-04"]] as const;
  for (const [reason, en, ko, given] of cases) {
    const key = `h-exc-${reason}`;
    s.setHw(key, ALTAIR, { text: "Linear equations, step 1", units: ["ZZ01|21|1"], item_count: 5, free_days: 3, given_on: given, due_on: TODAY });
    expect(s.send({ do: "not_here", student: ALTAIR, day: TODAY, here: false, reason, homework: key }, [`lesson_record:${ALTAIR}|${TODAY}`, `homework:${key}`]).is).toBe("kept");
    const b = await openWithService(s, ALTAIR, key, { offer: null });
    expect(b.t.says()).toContain("Excused");
    expect(b.t.says()).toContain(en);
    b.desk.settings.language = "ko";
    expect(b.t.says()).toContain(ko);
    b.desk.close();
  }
  // "Here" gives the excused homework back so it is open again (state: "given").
  const hKey = "h-exc-ill";
  expect(s.send({ do: "not_here", student: ALTAIR, day: TODAY, here: true, homework: hKey }, [`lesson_record:${ALTAIR}|${TODAY}`, `homework:${hKey}`]).is).toBe("kept");
  expect(s.store.get("homework", hKey)?.props["state"]).toBe("given");
  const reopened = await s.ask({ student: ALTAIR, homework: hKey, day: TODAY });
  expect(reopened.code).toBeUndefined();
  expect(reopened.view.presses).toEqual([]);
  expect(reopened.content["absent_reason"]).toBeUndefined();
  expect(reopened.content["done_percent"]).toBe(100);
});

test("Q17 torn tabs carry a unit only when the homework unambiguously names one unit; never guessed from words or shown as a raw key", async () => {
  const s = makeService();
  // One named unit -> every tab belongs to it, with its title from sql_book.
  s.setHw("h-one-unit", VEGA, { text: MULTI_TEXT, units: ["ZZ01|12|2"], item_count: 7, free_days: 4, given_on: "2027-01-02" });
  const one = await s.ask({ student: VEGA, homework: "h-one-unit", day: TODAY });
  const oneTabs = one.content["tabs"] as { unit_key: string | null; unit_title: string | null }[];
  expect(oneTabs.every((t) => t.unit_key === "ZZ01|12|2" && t.unit_title === "Step 2")).toBe(true);

  // Two named units -> ambiguous, so tabs stay with the homework (never guessed from "Prime factors" or "Common divisors").
  s.setHw("h-two-units", VEGA, { text: MULTI_TEXT, units: ["ZZ01|11|1", "ZZ01|12|1"], item_count: 7, free_days: 4, given_on: "2027-01-03" });
  const two = await s.ask({ student: VEGA, homework: "h-two-units", day: TODAY });
  const twoTabs = two.content["tabs"] as { unit_key: string | null; unit_title: string | null }[];
  expect(twoTabs.every((t) => t.unit_key === null && t.unit_title === null)).toBe(true);

  // Zero named units -> stays with the homework.
  s.setHw("h-no-unit", VEGA, { text: MULTI_TEXT, units: [], item_count: 7, free_days: 4, given_on: "2027-01-04" });
  const none = await s.ask({ student: VEGA, homework: "h-no-unit", day: TODAY });
  const noneTabs = none.content["tabs"] as { unit_key: string | null; unit_title: string | null }[];
  expect(noneTabs.every((t) => t.unit_key === null && t.unit_title === null)).toBe(true);

  // Unknown unit key -> title is null, and the screen never displays the key.
  const b = await openWithService(s, VEGA, "h-one-unit", { offer: null });
  expect(b.t.says()).toContain("Step 2");
  expect(b.t.says()).not.toContain("ZZ01|12|2");
  b.desk.close();
});

test("Q14 offline check is kept on the device and counted in the head", async () => {
  const s = makeService();
  const b = await openWithService(s, VEGA, H_VEGA, { offer: { hidden: false } });
  b.page.setLine({ away: true });
  await wait(10);
  expect(b.t.press("grade:4")).toBe("");
  await until(() => b.t.stand().is === "kept_here");
  expect(b.desk.outbox.count).toBe(1);
  b.page.setLine({ away: false });
  b.desk.flushMoments();
  b.desk.outbox.wake();
  await until(() => b.t.stand().is === "kept");
  await until(() => b.t.job.held(`homework:${H_VEGA}`) === "");
  expect(s.store.get("homework", H_VEGA)?.props).toMatchObject({ state: "checked", grade: "4", not_done: [], done_percent: 100 });
  const offCheck = String((s.store.get("homework", H_VEGA)?.props["check"] as { native_key: string }).native_key);
  expect(s.store.get("homework_check", offCheck)?.props).toMatchObject({ grade: "4", not_done: [], done_percent: 100 });
  b.desk.close();
});

test("Q14 every word added for homework_check has English and Korean, and unused words are gone", () => {
  for (const k of ["hw_due", "hw_facts", "hw_items_n", "hw_free_days_n", "hw_open_today_n", "hw_units", "hw_tabs_share", "hw_torn_label", "hw_excused_note", "hw_standing", "hw_not_yet", "hw_not_stored", "hw_here_only", "hw_take_back", "hw_going_back", "hw_lifted", "hw_uncheck", "hw_back_lines", "hw_excuse", "hw_excuse_means", "hw_why_own", "hw_none_brought", "hw_rests", "hw_stamp_to_keep", "hw_this_now", "hw_next", "hw_seal_share", "hw_whole_counts"]) {
    expect(WORDS[k]).toBeDefined();
    expect(WORDS[k]![0].length).toBeGreaterThan(0);
    expect(WORDS[k]![1]).toMatch(/[가-힣]/);
  }
  expect(WORDS["hw_free_days_n"]).toEqual(["{n} free days", "숙제할 날 {n}일"]);
  expect(WORDS["hw_open_today_n"]).toEqual(["{n} open today", "오늘 할 문항 {n}개"]);
  expect(WORDS["hw_excused_note"]).toEqual(["Absent, so this homework is not checked. If the pupil comes after all, press Here.", "결석이라 이 숙제는 검사하지 않습니다. 늦게라도 왔으면 '출석'을 누르세요."]);
  expect(WORDS["hw_standing"]).toEqual(["Kept now", "저장된 검사"]);
  expect(WORDS["hw_unit_unassigned"]).toBeUndefined();
  expect(WORDS["hw_choose_grade"]).toBeUndefined();
  expect(WORDS["hw_all_selected"]).toBeUndefined();
});

test("R7 grade A then B+ in the same drawer asks correction and keeps the old check readable", async () => {
  const s = makeService();
  const b = await openWithService(s, VEGA, H_VEGA, { offer: { hidden: false } });
  expect(b.t.press("grade:4")).toBe("");
  b.desk.flushMoments();
  await until(() => b.t.stand().is === "kept");
  const firstCheckKey = String((s.store.get("homework", H_VEGA)?.props["check"] as { native_key: string }).native_key);
  // Frame automatically re-reads after kept so the next grade press sees the standing check.
  await until(() => b.t.job.held(`homework:${H_VEGA}`) === "" && b.t.job.ready && b.t.job.answer?.content["standing_grade"] === "4", "re-read after kept");
  expect(imprint(b)).toBe("A");
  expect(b.t.press("grade:3")).toBe("");
  expect(b.sent).toHaveLength(1);
  expect(b.byPress("why:typo")).toBe(true);
  expect(b.byPress("why:new_fact")).toBe(true);
  expect(b.byPress("why:changed_mind")).toBe(true);
  b.t.press("why:changed_mind");
  b.desk.flushMoments();
  await until(() => b.sent.length === 2);
  expect(b.sent[1]).toMatchObject({ do: "check_homework", homework: H_VEGA, grade: "3", correction: "changed_mind" });
  expect(s.store.get("homework", H_VEGA)?.props).toMatchObject({ state: "checked", grade: "3", not_done: [], done_percent: 100 });
  const secondCheckKey = String((s.store.get("homework", H_VEGA)?.props["check"] as { native_key: string }).native_key);
  expect(secondCheckKey).not.toBe(firstCheckKey);
  expect(s.store.get("homework_check", firstCheckKey)?.props).toMatchObject({ grade: "4", not_done: [], done_percent: 100 });
  expect(s.store.get("homework_check", secondCheckKey)?.props).toMatchObject({ grade: "3", not_done: [], done_percent: 100, correction: "changed_mind" });
  b.desk.close();
});

test("R7 grade A, close, open from the real board, then B+ asks correction and keeps the old check readable", async () => {
  const s = makeService();
  const b1 = await openWithService(s, VEGA, H_VEGA, { offer: { hidden: false } });
  expect(b1.t.press("grade:4")).toBe("");
  b1.desk.flushMoments();
  await until(() => b1.t.stand().is === "kept");
  const firstCheckKey = String((s.store.get("homework", H_VEGA)?.props["check"] as { native_key: string }).native_key);
  b1.desk.close();

  const boardRows = s.store.fn("sql_board", { students: [VEGA], today: TODAY, recent: "2027-01-04" }) as BoardRow[];
  const pupils = pupilsOf({ day: TODAY, part: 1 }, rowsById(boardRows), new Map(), new Map(), { other: "Other" });
  const vega = pupils.find((p) => p.key === VEGA)!;
  expect(vega.rest.some((r) => r.part === "homework" && r.key === H_VEGA)).toBe(false);
  expect(vega.checked).toBe(H_VEGA);
  const hwBoardRow = boardRows.find((r) => r.part === "homework" && r.key === H_VEGA)!;
  expect(hwBoardRow?.state).toBe("checked");
  expect(homeworkFace.waits(hwBoardRow, TODAY)).toBe(false);
  const input = homeworkFace.input(vega, undefined, TODAY) as { student: string; homework: string; day: string };
  expect(input).toEqual({ student: VEGA, homework: H_VEGA, day: TODAY });

  const b2 = await openWithService(s, input.student, input.homework, { offer: null });
  expect(imprint(b2)).toBe("A");
  expect(b2.t.press("grade:3")).toBe("");
  expect(b2.sent).toHaveLength(0);
  expect(b2.byPress("why:typo")).toBe(true);
  b2.t.press("why:typo");
  b2.desk.flushMoments();
  await until(() => b2.sent.length === 1);
  expect(b2.sent[0]).toMatchObject({ do: "check_homework", homework: H_VEGA, grade: "3", correction: "typo" });
  expect(s.store.get("homework", H_VEGA)?.props).toMatchObject({ state: "checked", grade: "3", not_done: [], done_percent: 100 });
  const secondCheckKey = String((s.store.get("homework", H_VEGA)?.props["check"] as { native_key: string }).native_key);
  expect(s.store.get("homework_check", firstCheckKey)?.props).toMatchObject({ grade: "4", not_done: [], done_percent: 100 });
  expect(s.store.get("homework_check", secondCheckKey)?.props).toMatchObject({ grade: "3", not_done: [], done_percent: 100, correction: "typo" });
  b2.desk.close();
});

test("R7 after changed since question and Take mine, the next draft is read anew and asks correction", async () => {
  const s = makeService();
  expect(s.send({ do: "check_homework", homework: H_VEGA, all_done: true, not_done: [], done_percent: 100, grade: "4", blind: false }, [`homework:${H_VEGA}`]).is).toBe("kept");
  const b = await openWithService(s, VEGA, H_VEGA, { offer: null });
  // Another device corrects A -> A+ before this drawer's press lands.
  expect(s.send({ do: "check_homework", homework: H_VEGA, all_done: true, not_done: [], done_percent: 100, grade: "5", correction: "new_fact", blind: false }, [`homework:${H_VEGA}`]).is).toBe("kept");
  expect(b.t.press("grade:3")).toBe("");
  b.t.press("why:typo");
  b.desk.flushMoments();
  await until(() => b.t.stand().is === "changed");
  b.t.job.settle("take_mine");
  await wait(20);
  expect(b.desk.why?.is).toBe("correction");
  expect(b.t.press("why:changed_mind")).toBe("");
  b.desk.flushMoments();
  await until(() => b.t.stand().is === "kept");
  await until(() => b.t.job.held(`homework:${H_VEGA}`) === "" && b.t.job.ready && b.t.job.answer?.content["standing_grade"] === "3", "re-read after take_mine");
  expect(imprint(b)).toBe("B+");
  expect(b.t.press("grade:2")).toBe("");
  expect(b.byPress("why:new_fact")).toBe(true);
  b.t.press("why:new_fact");
  b.desk.flushMoments();
  await until(() => b.sent.at(-1)?.do === "check_homework" && (b.sent.at(-1) as { grade?: string }).grade === "2");
  expect(b.sent.at(-1)).toMatchObject({ grade: "2", correction: "new_fact" });
  expect(s.store.get("homework", H_VEGA)?.props).toMatchObject({ state: "checked", grade: "2", not_done: [], done_percent: 100 });
  const finalCheck = String((s.store.get("homework", H_VEGA)?.props["check"] as { native_key: string }).native_key);
  expect(s.store.get("homework_check", finalCheck)?.props).toMatchObject({ grade: "2", not_done: [], done_percent: 100, correction: "new_fact" });
  b.desk.close();
});

test("R15 nothing can be pressed before job.answer is read and All done · A is not lit", async () => {
  const s = makeService();
  const b = await bench({ faces: [homeworkFace], kinds: [homeworkKind], size: "pc" });
  b.desk.settings.language = "en";
  let resolveJob!: () => void;
  b.page.job = () => new Promise((res) => {
    resolveJob = () => {
      void s.ask({ student: VEGA, homework: H_VEGA, day: TODAY }).then((answer) => res({ view: answer.view, example: false, answer }));
    };
  });
  b.page.jobs.beside.proposals = [{ object: `homework:${H_VEGA}`, rule: RULE, value: { all_done: true, grade: "4" }, reason: "all_done_a", hidden: false }];
  b.page.jobs.tellBeside();
  await wait();
  const openPromise = b.tool(VEGA, { student: VEGA, homework: H_VEGA, day: TODAY });
  await wait(10);
  const job = [...b.desk.jobs.values()][0]!;
  expect(job.answer).toBeUndefined();
  const drawn = homeworkFace.draw!(job);
  const nodes = (function flat(n: unknown): ReturnType<typeof job.desk.pupils> extends never ? never : { props: Record<string, unknown> }[] {
    if (Array.isArray(n)) return n.flatMap(flat);
    if (typeof n === "object" && n !== null && "props" in n) return [n as { props: Record<string, unknown> }, ...flat((n as { children?: unknown }).children)];
    return [];
  })(drawn);
  const gradeBtn = nodes.find((n) => n.props["data-press"] === "grade:4");
  if (gradeBtn) {
    expect(gradeBtn.props["aria-disabled"]).toBe("true");
    if (typeof gradeBtn.props["press"] === "function") (gradeBtn.props["press"] as () => void)();
  }
  expect(b.sent).toHaveLength(0);
  resolveJob();
  await openPromise;
  b.desk.close();
});

test("R15 Not done (미숙제) with nothing torn keeps every line, 0%, all_done=false; with only some torn it shows every line missing before it stores that", async () => {
  const s = makeService();
  s.setHw("h-nd-all", VEGA, { text: MULTI_TEXT, units: [], item_count: 7, free_days: 4, due_on: TODAY });
  const b1 = await openWithService(s, VEGA, "h-nd-all", { offer: null });
  expect(b1.t.press("grade:0")).toBe("");
  b1.desk.flushMoments();
  await until(() => b1.sent.length === 1);
  expect(b1.sent[0]).toMatchObject({
    do: "check_homework",
    homework: "h-nd-all",
    all_done: false,
    done_percent: 0,
    grade: "0",
    not_done: partsOf(MULTI_TEXT).parts.map((p) => p.text),
  });
  expect(s.store.get("homework", "h-nd-all")?.props).toMatchObject({
    state: "checked",
    grade: "0",
    done_percent: 0,
    not_done: partsOf(MULTI_TEXT).parts.map((p) => p.text),
  });
  b1.desk.close();

  const s2 = makeService();
  s2.setHw("h-nd-one", VEGA, { text: MULTI_TEXT, units: [], item_count: 7, free_days: 4, given_on: "2027-01-03", due_on: TODAY });
  const b2 = await openWithService(s2, VEGA, "h-nd-one", { offer: null });
  b2.t.press("tab:1");
  b2.t.press("grade:0");
  expect(b2.sent).toHaveLength(0);
  expect(b2.t.says().split("Missing").length - 1).toBe(3);
  expect(b2.t.says()).toContain("done 0 %");
  expect(b2.t.says()).toContain("Not stored yet");
  b2.desk.flushMoments();
  await until(() => b2.sent.length === 1);
  expect(b2.sent[0]).toMatchObject({
    do: "check_homework",
    homework: "h-nd-one",
    all_done: false,
    done_percent: 0,
    grade: "0",
    not_done: partsOf(MULTI_TEXT).parts.map((p) => p.text),
  });
  b2.desk.close();
});

test("R12 homework_check input returns null for a homework whose day is later than today", () => {
  const boardRows = memoryStore().fn("sql_board", { students: [VEGA], today: TODAY, recent: "2027-01-04" }) as BoardRow[];
  const vega = pupilsOf({ day: TODAY, part: 1 }, rowsById(boardRows), new Map(), new Map(), { other: "Other" }).find((p) => p.key === VEGA)!;
  const hwRow: BoardRow = { part: "homework", student: VEGA, key: "h-future", revision: "r1", about: "", label: "Future", state: "given", kind: "", day: "2027-01-20", n: 5, text: "", early: 0, copied: 0, was: "" };
  expect(homeworkFace.input(vega, hwRow, TODAY)).toBeNull();
  expect(homeworkFace.input(vega, { ...hwRow, day: TODAY }, TODAY)).toEqual({ student: VEGA, homework: "h-future", day: TODAY });
  expect(homeworkFace.input(vega, { ...hwRow, day: "2027-01-10" }, TODAY)).toEqual({ student: VEGA, homework: "h-future", day: TODAY });
});

test("B1 with a checked homework of today and another given for a later day, the tool opens the checked one (then excused)", () => {
  const boardRows = memoryStore().fn("sql_board", { students: [VEGA], today: TODAY, recent: "2027-01-04" }) as BoardRow[];
  const vegaBase = pupilsOf({ day: TODAY, part: 1 }, rowsById(boardRows), new Map(), new Map(), { other: "Other" }).find((p) => p.key === VEGA)!;
  const futureRow: BoardRow = { part: "homework", student: VEGA, key: "h-future", revision: "r1", about: "", label: "Future", state: "given", kind: "", day: "2027-01-20", n: 5, text: "", early: 0, copied: 0, was: "" };
  expect(homeworkFace.input({ ...vegaBase, checked: "h-checked-today", excused: "h-excused-today" }, futureRow, TODAY)).toEqual({ student: VEGA, homework: "h-checked-today", day: TODAY });
  expect(homeworkFace.input({ ...vegaBase, checked: "", excused: "h-excused-today" }, futureRow, TODAY)).toEqual({ student: VEGA, homework: "h-excused-today", day: TODAY });
});

test("B2 when standing grade is Not done with every line missing and he presses another grade, tabs begin untorn (A with 100%)", async () => {
  const s = makeService();
  s.setHw("h-nd-reset", VEGA, { text: MULTI_TEXT, units: [], item_count: 7, free_days: 4, due_on: TODAY });
  const allLines = partsOf(MULTI_TEXT).parts.map((p) => p.text);
  expect(s.send({ do: "check_homework", homework: "h-nd-reset", all_done: false, not_done: allLines, done_percent: 0, grade: "0", blind: false }, ["homework:h-nd-reset"]).is).toBe("kept");

  // Also check derive directly when grade changes from "0" (all missing) to "4" without torn edits.
  const d = await s.ask({ student: VEGA, homework: "h-nd-reset", day: TODAY }, { grade: "4" });
  expect(d.content).toMatchObject({ grade: "4", all_done: true, not_done: [], done_percent: 100 });

  const b = await openWithService(s, VEGA, "h-nd-reset", { offer: null });
  expect(imprint(b)).toBe("Not done");
  expect(b.t.press("grade:4")).toBe("");
  expect(b.t.press("why:changed_mind")).toBe("");
  b.desk.flushMoments();
  await until(() => b.sent.length === 1);
  expect(b.sent[0]).toMatchObject({
    do: "check_homework",
    homework: "h-nd-reset",
    all_done: true,
    not_done: [],
    done_percent: 100,
    grade: "4",
    correction: "changed_mind",
  });
  expect(s.store.get("homework", "h-nd-reset")?.props).toMatchObject({
    state: "checked",
    grade: "4",
    not_done: [],
    done_percent: 100,
  });
  b.desk.close();
});

test("standing check with unmatched missing lines shows them, never says all done or 100%, and takes newly torn tabs", async () => {
  const s = makeService();
  s.setHw("h-unmatched", VEGA, { text: MULTI_TEXT, units: [], item_count: 7, free_days: 4, due_on: TODAY });
  expect(s.send({ do: "check_homework", homework: "h-unmatched", all_done: false, not_done: ["Old line A", "Old line B"], done_percent: 33, grade: "2", blind: false }, ["homework:h-unmatched"]).is).toBe("kept");

  const b = await openWithService(s, VEGA, "h-unmatched", { offer: null });
  expect(b.t.says()).toContain("Old line A");
  expect(b.t.says()).toContain("Old line B");
  expect(b.t.says()).not.toContain("100 %");
  expect(b.t.says()).not.toContain("All done · A");
  expect(b.t.says()).not.toContain("Included");
  // Tear tab 0 now and grade B+.
  b.t.press("tab:0");
  // Old kept lines stay readable after tearing a new tab.
  expect(b.t.says()).toContain("Old line A");
  expect(b.t.says()).toContain("Old line B");
  expect(b.t.press("grade:3")).toBe("");
  expect(b.byPress("why:new_fact")).toBe(true);
  b.t.press("why:new_fact");
  b.desk.flushMoments();
  await until(() => b.sent.length === 1);
  expect(b.sent[0]).toMatchObject({
    do: "check_homework",
    homework: "h-unmatched",
    all_done: false,
    not_done: [partsOf(MULTI_TEXT).parts[0]!.text, "Old line A", "Old line B"],
    done_percent: shareDone(5, 3),
    grade: "3",
    correction: "new_fact",
  });
  b.desk.close();
});

// ---- The stamp and its imprint (evaluation of the face, faults 1 to 9) ----

test("fault 1: after Not done is kept no key only selects, and Kept never stands beside lines he has changed since", async () => {
  const s = makeService();
  s.setHw("h-f1", VEGA, { text: MULTI_TEXT, units: [], item_count: 7, free_days: 4, due_on: TODAY });
  const b = await openWithService(s, VEGA, "h-f1", { offer: { hidden: false } });
  expect(b.t.press("grade:0")).toBe("");
  b.desk.flushMoments();
  await until(() => b.t.stand().is === "kept");
  await until(() => b.t.job.held("homework:h-f1") === "" && b.t.job.ready);
  expect(imprint(b)).toBe("Not done");
  expect(b.byPress("hw:all-done")).toBe(false);
  // The grade that stands takes no press while nothing has changed.
  expect(b.t.off("grade:0")).toBeDefined();
  expect(homeworkFace.unfinished!(b.t.job)).toBeNull();
  expect(b.t.press("tab:0")).toBe("");
  expect(b.t.stand().is).not.toBe("kept");
  expect(b.t.says()).toContain("Stamp a grade to keep it.");
  // What the store holds still stands there, and the way on is not offered over it.
  expect(imprint(b)).toBe("Not done");
  expect(b.byPress("hw:close")).toBe(false);
  expect(b.sent).toHaveLength(1);
  // Closed like this the board says so.
  expect(homeworkFace.unfinished!(b.t.job)).toBe("not_saved");
  b.desk.close();
});

test("until it is kept the stamp stands on the paper, and no imprint is seen", async () => {
  const s = makeService();
  const b = await openWithService(s, VEGA, H_VEGA, { offer: { hidden: false } });
  expect(imprint(b)).toBe("");
  expect(b.t.says()).toContain("Not checked");
  b.page.setLine({ away: true });
  await wait(10);
  expect(b.t.press("grade:4")).toBe("");
  await until(() => b.t.stand().is === "kept_here");
  expect(imprint(b)).toBe("");
  b.desk.flushMoments();
  expect(b.t.says()).toContain("Here only");
  b.page.setLine({ away: false });
  b.desk.outbox.wake();
  b.desk.flushMoments();
  await until(() => b.t.stand().is === "kept");
  expect(imprint(b)).toBe("A");
  b.desk.close();
});

test("fault 8: the tag on the board opens the homework, and after the stamp the way on is the next book, then the board", async () => {
  const b = await bench({ faces: [homeworkFace], kinds: [homeworkKind] });
  b.desk.faces = b.desk.faces.filter((f, i, l) => l.findIndex((x) => x.kind === f.kind) === i);
  const vega = b.desk.pupils().find((p) => p.key === VEGA)!, other = b.desk.pupils().find((p) => p.key !== VEGA)!;
  expect(tagOf(b.desk, vega)?.word).toBe("homework");
  tagOf(b.desk, vega)!.go();
  await until(() => b.desk.sheet?.is === "job" && b.desk.sheet.job.ready);
  const t = await b.tool(VEGA, { student: VEGA, homework: H_VEGA, day: TODAY });
  t.press("tab:0");
  expect(tagOf(b.desk, vega)).toMatchObject({ word: "homework_check", left: "not_saved" });
  t.press("grade:3");
  b.desk.flushMoments();
  await until(() => t.stand().is === "kept");
  expect(tagOf(b.desk, b.desk.pupils().find((p) => p.key === VEGA)!)?.left ?? "").toBe("");
  const row: BoardRow = { part: "homework", student: other.key, key: "h-more", revision: "1", about: "", label: "More", state: "given", kind: "", day: TODAY, n: 4, text: "", early: 0, copied: 0, was: "" };
  b.page.jobs.on.rows([row], []);
  await until(() => b.desk.pupils().find((p) => p.key === other.key)!.rest.some((r) => r.key === "h-more"));
  expect(t.says()).toContain(`Next: ${other.name}`);
  b.page.jobs.on.rows([], [row]);
  await until(() => !b.desk.pupils().find((p) => p.key === other.key)!.rest.some((r) => r.key === "h-more"));
  expect(t.press("hw:close")).toBe("");
  expect(b.desk.sheet).toBeNull();
  b.desk.close();
});

test("what is sent is seen: a grade on lines he never touched shows them all as brought, Not done shows none, before it is kept and after", async () => {
  for (const [code, share, label, count] of [["2", 100, "Included", 3], ["0", 0, "Missing", 3]] as const) {
    const s = makeService();
    s.setHw("h-seen", VEGA, { text: MULTI_TEXT, units: [], item_count: 7, free_days: 4, due_on: TODAY });
    const b = await openWithService(s, VEGA, "h-seen", { offer: null });
    // Nothing is claimed before the press, but what a whole line will mean is said.
    expect(b.t.says()).not.toContain(label);
    expect(b.t.says()).toContain("Lines left whole count as brought.");
    b.page.setLine({ away: true });
    await wait(10);
    expect(b.t.press(`grade:${code}`)).toBe("");
    const seen = (): void => {
      expect(b.t.says().split(label).length - 1).toBe(count);
      expect(b.t.says()).toContain(`Tabs done: ${share} %`);
      expect(b.t.says()).toContain(`done ${share} %`);
    };
    seen();
    b.page.setLine({ away: false });
    b.desk.outbox.wake();
    b.desk.flushMoments();
    await until(() => b.t.stand().is === "kept");
    seen();
    await until(() => b.t.job.held("homework:h-seen") === "" && b.t.job.ready);
    seen();
    expect(b.sent[0]).toMatchObject({ done_percent: share });
    b.desk.close();
  }
});

// ---- The second round of the evaluation ----

/** The whole imprint, and what he has changed since beside it. */
const red = (b: { t: Tool }): string => text(b.t.drawn().find((n) => String(n.props.class ?? "").includes("hw-seal"))).replace(/\s+/g, " ").trim();
const beside = (b: { t: Tool }): string => text(b.t.drawn().find((n) => n.props.class === "hw-now") ?? "").replace(/\s+/g, " ").trim();
const settledCheck = (b: { t: Tool; desk: Bench["desk"] }, key: string): Promise<void> => until(() => { b.desk.flushMoments(); return b.t.stand().is === "kept" && b.t.job.held(`homework:${key}`) === "" && b.t.job.ready; });

test("round 2, 1: while he corrects, the red says only what is stored; what is torn and stamped now stands apart", async () => {
  const s = makeService();
  s.setHw("h-r1", VEGA, { text: MULTI_TEXT, units: [], item_count: 7, free_days: 4, due_on: TODAY });
  const b = await openWithService(s, VEGA, "h-r1", { offer: null });
  b.t.press("grade:4");
  b.desk.flushMoments();
  await settledCheck(b, "h-r1");
  expect(red(b)).toBe("A done 100 %");
  expect(beside(b)).toBe("");
  b.t.press("tab:1");
  expect(red(b)).toBe("A done 100 %");
  expect(beside(b)).toBe("Tabs done: 67 % Not stored yet");
  b.t.press("grade:3");
  expect(b.desk.why?.required).toBe(true);
  expect(red(b)).toBe("A done 100 %");
  expect(beside(b)).toBe("B+ Tabs done: 67 % Not stored yet");
  b.t.press("tab:2");
  expect(red(b)).toBe("A done 100 %");
  expect(beside(b)).toBe("B+ Tabs done: 33 % Not stored yet");
  b.t.press("why:typo");
  b.desk.flushMoments();
  await until(() => b.sent.length === 2);
  b.desk.flushMoments();
  await settledCheck(b, "h-r1");
  expect(red(b)).toBe("B+ done 33 %");
  expect(beside(b)).toBe("");
  // From here to "Not done": it means all lines, and that is seen while he is asked why.
  b.t.press("grade:0");
  expect(red(b)).toBe("B+ done 33 %");
  expect(beside(b)).toBe("Not done Tabs done: 0 % Not stored yet");
  expect(b.t.says().split("Missing").length - 1).toBe(3);
  // A line put back is no "Not done" any more.
  b.t.press("tab:0");
  expect(b.desk.why).toBeNull();
  expect(beside(b)).toBe("Tabs done: 33 % Not stored yet");
  expect(b.sent).toHaveLength(2);
  b.desk.close();
});

test("round 2, 2: he is here and has a reason: excused with it, no grade and no share, and a grade can take its place", async () => {
  for (const [id, own, says] of [["excuse:hw_why_book", "", "Forgot the book"], ["excuse:own", "  Moved house ", "Moved house"]] as const) {
    const s = makeService();
    const b = await openWithService(s, VEGA, H_VEGA, { offer: { hidden: false } });
    b.t.press("tab:0");
    expect(b.t.press("hw:excuse")).toBe("");
    expect(b.sent).toHaveLength(0);
    expect(b.t.drawn().filter((n) => /^excuse:hw_/.test(String(n.props["data-press"] ?? "")))).toHaveLength(4);
    if (own) {
      expect(b.t.off("excuse:own")).toBeDefined();
      b.t.drawn().find((n) => n.props["data-field"] === "excuse_text")!.props.input!(own);
    }
    b.t.press(id);
    b.desk.flushMoments();
    await until(() => b.sent.length === 1);
    expect(b.sent[0]).toMatchObject({ do: "check_homework", homework: H_VEGA, all_done: false, not_done: [], absent_reason: says });
    expect(b.sent[0]).not.toHaveProperty("grade");
    b.desk.flushMoments();
    await settledCheck(b, H_VEGA);
    expect(s.store.get("homework", H_VEGA)?.props).toMatchObject({ state: "excused", absent_reason: says, done_percent: -1, not_done: [], grade: "" });
    expect(red(b)).toBe("");
    const slip = text(b.t.drawn().find((n) => n.props.class === "hw-slip")).replace(/\s+/g, " ").trim();
    expect(slip).toBe(`Has a reason ${says}`);
    expect(b.t.says()).not.toContain("%");
    expect(b.t.says()).not.toContain("Absent");
    expect(b.t.off("hw:excuse")).toBeDefined();
    // He shows it after all.
    b.t.press("grade:2");
    expect(b.desk.why).toMatchObject({ was: "hw_excuse", required: true });
    b.t.press("why:new_fact");
    b.desk.flushMoments();
    await until(() => b.sent.length === 2);
    b.desk.flushMoments();
    await settledCheck(b, H_VEGA);
    expect(s.store.get("homework", H_VEGA)?.props).toMatchObject({ state: "checked", grade: "2", absent_reason: "" });
    b.desk.close();
  }
});

test("round 2, 3: a save that was refused names its pupil and its tool wherever it is told", async () => {
  const s = makeService();
  const b = await openWithService(s, VEGA, H_VEGA, { offer: null });
  b.page.answer = (p: Press) => ({ is: "refused", tap: p.tap, code: "store_away" });
  b.t.press("grade:3");
  b.desk.flushMoments();
  await until(() => b.desk.unsettled().length === 1);
  const vega = b.desk.nameOf(VEGA), other = b.desk.pupils().find((p) => p.key !== VEGA)!;
  const t2 = await b.tool(other.key, { student: other.key, homework: "h-other", day: TODAY });
  const told = text(t2.drawn().find((n) => n.props["role"] === "alert")).trim();
  expect(told.startsWith(`${vega}, Homework check`)).toBe(true);
  // One that was put aside: the bar above the board names it too.
  b.page.jobs.beside.aside = [{ tap: "tap-aside-000001", do: "check_homework", object: `homework:${H_VEGA}`, student: VEGA, choice: "", at: SEED_TIME, device: "phone", code: "any_other" }];
  b.page.jobs.tellBeside();
  await until(() => b.desk.aside.length === 1);
  expect(text(asideBar(b.desk))).toContain(`${vega}, Homework check`);
  b.desk.close();
});

test("round 2, 4: a grade for a homework of which nothing was brought is his to give, and is said beside the stamp", async () => {
  const s = makeService();
  s.setHw("h-r4", VEGA, { text: MULTI_TEXT, units: [], item_count: 7, free_days: 4, due_on: TODAY });
  const b = await openWithService(s, VEGA, "h-r4", { offer: null });
  for (const i of [0, 1, 2]) b.t.press(`tab:${i}`);
  expect(b.t.says()).not.toContain("with no line brought");
  expect(b.t.press("grade:5")).toBe("");
  expect(b.t.says()).toContain("A+, with no line brought");
  b.desk.flushMoments();
  await settledCheck(b, "h-r4");
  expect(b.sent[0]).toMatchObject({ grade: "5", done_percent: 0, all_done: false });
  expect(red(b)).toBe("A+ done 0 %");
  expect(b.t.says()).toContain("A+, with no line brought");
  b.desk.close();
});

test("round 2, 5: the stamps of the next book rest until it lies still, and a hand that taps on marks nothing", async () => {
  const b = await bench({ faces: [homeworkFace], kinds: [homeworkKind] });
  b.desk.faces = b.desk.faces.filter((f, i, l) => l.findIndex((x) => x.kind === f.kind) === i);
  const other = b.desk.pupils().find((p) => p.key !== VEGA)!;
  const row: BoardRow = { part: "homework", student: other.key, key: "h-more", revision: "1", about: "", label: "More", state: "given", kind: "", day: TODAY, n: 4, text: "", early: 0, copied: 0, was: "" };
  b.page.jobs.on.rows([row], []);
  await until(() => b.desk.pupils().find((p) => p.key === other.key)!.rest.some((r) => r.key === "h-more"));
  const t = await b.tool(VEGA, { student: VEGA, homework: H_VEGA, day: TODAY });
  // The first book is opened by his own press on the board: nothing rests.
  expect(t.off("grade:3")).toBeUndefined();
  t.press("grade:3");
  b.desk.flushMoments();
  await until(() => t.stand().is === "kept");
  t.press("hw:next");
  await until(() => b.desk.sheet?.is === "job" && b.desk.sheet.job.subject === other.key && b.desk.sheet.job.ready);
  const t2 = await b.tool(other.key, { student: other.key, homework: "h-more", day: TODAY });
  const tap = (id: string): void => t2.drawn().find((n) => n.props["data-press"] === id)!.props.press!();
  expect(t2.drawn().some((n) => n.props.class === "hw-rack rests")).toBe(true);
  // Six quick taps, the last ones after the 0.86 s.
  for (let i = 0; i < 6; i++) { tap("grade:3"); tap("tab:0"); b.clock.ms += 200; }
  expect(b.sent).toHaveLength(1);
  expect(t2.job.edits).toEqual({});
  expect(t2.off("grade:3")).toBeDefined();
  // He pauses, and the stamps stand up.
  b.clock.ms += 400;
  expect(t2.off("grade:3")).toBeUndefined();
  tap("grade:3");
  b.desk.flushMoments();
  await until(() => b.sent.length === 2);
  expect(b.sent[1]).toMatchObject({ homework: "h-more", grade: "3" });
  b.desk.close();
});

// ---- The way back ----

const ZED = (b: Bench): void => { b.desk.takeBack(); };
/** The words on the key under the stamp or the imprint. */
const wayBack = (b: { t: Tool }): string => text(b.t.drawn().find((n) => n.props.class === "hw-back") ?? "").trim();

test("fault 3: a stamp still in his hand goes back whole, by the key and by Ctrl+Z, and the store hears nothing", async () => {
  for (const back of [(b: Bench & { t: Tool }): void => { b.t.press("hw:take-back"); }, ZED]) {
    const s = makeService();
    s.setHw("h-back", VEGA, { text: MULTI_TEXT, units: [], item_count: 7, free_days: 4, due_on: TODAY });
    const b = await openWithService(s, VEGA, "h-back", { offer: null });
    b.t.press("tab:1");
    b.t.press("grade:3");
    expect(b.t.says()).toContain("Not stored yet");
    expect(wayBack(b)).toBe("Take back");
    back(b);
    await wait(20);
    b.desk.flushMoments();
    await wait(20);
    expect(b.sent).toHaveLength(0);
    // His torn line is as it was before the stamp.
    expect(b.t.job.edits).toEqual({ torn: [1] });
    expect(b.t.off("grade:3")).toBeUndefined();
    // Next, the lines.
    ZED(b);
    expect(b.t.job.edits).toEqual({});
    b.desk.close();
  }
});

test("fault 3: a check stored since he opened the tool goes back by the key and by Ctrl+Z, without a reason", async () => {
  for (const back of [(b: Bench & { t: Tool }): void => { b.t.press("hw:take-back"); }, ZED]) {
    const s = makeService();
    const b = await openWithService(s, VEGA, H_VEGA, { offer: { hidden: false } });
    b.t.press("grade:4");
    await settledCheck(b, H_VEGA);
    // Lines he has changed since go back first, and the key says so.
    b.t.press("tab:0");
    expect(wayBack(b)).toBe("Undo lines");
    back(b);
    await until(() => b.t.job.ready);
    expect(b.sent).toHaveLength(1);
    expect(imprint(b)).toBe("A");
    expect(wayBack(b)).toBe("Take back");
    back(b);
    await until(() => b.sent.length === 2);
    expect(b.sent[1]).toMatchObject({ do: "uncheck_homework", homework: H_VEGA });
    await settledCheck(b, H_VEGA);
    expect(s.store.get("homework", H_VEGA)?.props["state"]).toBe("given");
    expect(imprint(b)).toBe("");
    expect(b.t.says()).toContain("Taken back");
    // And he stamps anew, without a reason.
    b.t.press("grade:2");
    expect(b.desk.why).toBeNull();
    await settledCheck(b, H_VEGA);
    expect(imprint(b)).toBe("B");
    b.desk.close();
  }
});

test("fault 3: a check from before this opening is never touched by Ctrl+Z; only the key that says so takes it back", async () => {
  const s = makeService();
  const b = await openWithService(s, VEGA, H_VEGA, { offer: null });
  b.t.press("grade:4");
  await settledCheck(b, H_VEGA);
  b.desk.show(null);
  await b.desk.openJob("homework_check", VEGA, { student: VEGA, homework: H_VEGA, day: TODAY });
  expect(wayBack(b)).toBe("Uncheck");
  ZED(b);
  await wait(20);
  expect(b.sent).toHaveLength(1);
  expect(b.t.says()).toContain("Nothing to take back here");
  b.t.press("hw:take-back");
  await until(() => b.sent.length === 2);
  expect(b.sent[1]!.do).toBe("uncheck_homework");
  b.desk.close();
  // Closed with the stamp still in his hand, stored after he has opened it again: it is from before as well.
  const s3 = makeService();
  const d = await openWithService(s3, VEGA, H_VEGA, { offer: null });
  d.t.press("grade:4");
  d.desk.show(null);
  await d.desk.openJob("homework_check", VEGA, { student: VEGA, homework: H_VEGA, day: TODAY });
  expect(wayBack(d)).toBe("Take back");
  await settledCheck(d, H_VEGA);
  expect(wayBack(d)).toBe("Uncheck");
  ZED(d);
  await wait(20);
  expect(d.sent).toHaveLength(1);
  d.desk.close();
  // On another page, of another day of his: the same.
  const s2 = makeService();
  s2.send({ do: "check_homework", homework: H_VEGA, all_done: true, not_done: [], done_percent: 100, grade: "4", blind: false }, [`homework:${H_VEGA}`]);
  const c = await openWithService(s2, VEGA, H_VEGA, { offer: null });
  expect(wayBack(c)).toBe("Uncheck");
  ZED(c);
  await wait(20);
  expect(c.sent).toHaveLength(0);
  // An open question about it goes back by Ctrl+Z, and the check stays.
  c.t.press("grade:3");
  expect(c.desk.why?.required).toBe(true);
  ZED(c);
  expect(c.desk.why).toBeNull();
  expect(imprint(c)).toBe("A");
  expect(c.sent).toHaveLength(0);
  c.desk.close();
});

test("a check taken back that the record of today still tells: said where he is, and with the name on another page", async () => {
  const s = makeService();
  const b = await openWithService(s, VEGA, H_VEGA, { offer: null });
  const stored = b.page.answer.bind(b.page);
  b.page.answer = (p: Press) => { const a = stored(p); return p.do === "uncheck_homework" && "is" in a && a.is === "kept" ? { ...a, note: "in_record_today" } : a; };
  b.t.press("grade:4");
  await settledCheck(b, H_VEGA);
  b.t.press("hw:take-back");
  await settledCheck(b, H_VEGA);
  const word = "It stands in the record of today", other = b.desk.pupils().find((p) => p.key !== VEGA)!;
  expect(text(b.t.drawn().find((n) => n.props.class === "hw-word"))).toContain(word);
  // Seen there: nothing asks for it again elsewhere.
  expect(toTell(b.desk)).toBeUndefined();
  // Gone on before it was answered: there it is told, and whose it is.
  b.t.press("grade:4");
  await settledCheck(b, H_VEGA);
  b.t.press("hw:take-back");
  await b.desk.openJob("homework_check", other.key, { student: other.key, homework: "h-none", day: TODAY });
  await until(() => toTell(b.desk) !== undefined);
  expect(text(outcome(b.desk, toTell(b.desk)!))).toContain(`${b.desk.nameOf(VEGA)}, Homework check ${word}`);
  b.desk.close();
});

test("while the stamp is in his hand a line torn after it goes with it, and Not done leaves no lines behind for the next grade", async () => {
  const s = makeService();
  s.setHw("h-hand", VEGA, { text: MULTI_TEXT, units: [], item_count: 7, free_days: 4, due_on: TODAY });
  const b = await openWithService(s, VEGA, "h-hand", { offer: null });
  b.t.press("grade:3");
  b.t.press("tab:2");
  expect(b.t.says()).toContain("done 67 %");
  expect(b.t.says()).toContain("Not stored yet");
  // Not done over it: every line, and then B with the lines as he had them.
  b.t.press("grade:0");
  expect(b.t.says()).toContain("done 0 %");
  b.t.press("grade:2");
  expect(b.t.says()).toContain("done 67 %");
  // A reason over it, and back to a grade.
  b.t.press("hw:excuse");
  b.t.press("excuse:hw_why_ill");
  expect(b.t.says()).not.toContain("67 %");
  b.t.press("grade:1");
  await until(() => { b.desk.flushMoments(); return b.sent.length === 1; });
  expect(b.sent[0]).toMatchObject({ grade: "1", done_percent: 67, not_done: [partsOf(MULTI_TEXT).parts[2]!.text] });
  expect(b.sent[0]).not.toHaveProperty("absent_reason");
  await settledCheck(b, "h-hand");
  expect(red(b)).toBe("C done 67 %");
  b.desk.close();
});
