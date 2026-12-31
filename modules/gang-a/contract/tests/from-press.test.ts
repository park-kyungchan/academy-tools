/** The batches of `fromPress` as data: action, parameters, order. What the store then says of them is D1 and Q88. */
import { expect, test } from "bun:test";
import { approvalDigest } from "../effect/approval.ts";
import { EFFECT_RULES } from "../effect/rules.ts";
import { pupilKeyOf, storeRef as ref } from "../keys.ts";
import type { Drawn, PressContext, ShownItem } from "../messages/context.ts";
import { CLINIC_ITEMS, press as pressSchema } from "../messages/press.ts";
import { afterKept, afterOwn, writesOver } from "../messages/saw.ts";
import { actions } from "../schema/actions.ts";
import { agrees, answerTo, fromPress, whatStandsThere } from "../store/from-press.ts";
import type { EffectKind } from "../vocabulary.ts";

type Props = Record<string, unknown>;
interface World { has?: Record<string, Props>; ask?: Record<string, unknown | ((a: Props) => unknown)>; draft?: Partial<Drawn> | null; shown?: Record<string, ShownItem>; there?: PressContext["there"] }
const NOW = "2027-01-11T09:00:00Z", TAP = "tap-under-test", V = "p-a", W = "p-b";
const context = (w: World = {}): PressContext => ({
  teacher: "t-1", now: NOW, find: (t, k) => { const props = w.has?.[`${t}:${k}`]; return props ? { key: k, revision: `r-${k}`, props } : null; },
  ask: (fn, a) => { const x = w.ask?.[fn]; return typeof x === "function" ? (x as (a: Props) => unknown)(a as Props) : x ?? []; },
  was: () => null, ruleOf: (k) => EFFECT_RULES[k as EffectKind], shown: (i) => w.shown?.[i] ?? null, there: w.there ?? (() => null), offered: () => null,
  draft: (p) => (w.draft === null || !("digest" in p) ? null : { digest: p.digest, stops: [], decisions: [], sittings: [], job: "print", pages: 1, ...w.draft }),
});
const parsed = (p: Props) => pressSchema.parse({ tap: TAP, at: "2027-01-11T08:59:00Z", device: "phone", saw: {}, ...p });
/** A page that looked: it names all that it writes over as it stands, unless the test says what it saw. */
const looked = (p: Props, w: World = {}): Record<string, string> => Object.fromEntries(writesOver(parsed(p), "t-1").filter((id) => w.has?.[id]).map((id) => [id, `r-${id.slice(id.indexOf(":") + 1)}`]));
const send = (p: Props, w?: World) => fromPress(parsed("saw" in p ? p : { ...p, saw: looked(p, w) }), context(w));
/** What was refused, or the names of the actions in their order. */
const said = (p: Props, w?: World): string => { const m = send(p, w); return m.ok ? m.batch.actions.map((a) => a.action_type).join(" ") : m.code; };
const made = (p: Props, w?: World): { action_type: string; parameters: Props }[] => { const m = send(p, w); if (!m.ok) throw new Error(m.code); return m.batch.actions; };
const one = (p: Props, name: string, w?: World): Props => made(p, w).find((a) => a.action_type === name)!.parameters;
const decided = { proposal_by: "nobody", seen: [], options: ["a"], blind: false, on_paper_first: false, expected: "e", check_on: "2027-02-01" };
const WHO = { teacher: ref("teacher", "t-1"), device: "phone", tapped_at: "2027-01-11T08:59:00Z" };
const items = (...ks: string[]) => ks.map((k) => ref("item", k));
const paper = (student: string | null, more: Props = {}): Props => ({ kind: "similar_items", state: "chosen", title: "Clinic", ...(student ? { student: ref("student", student) } : {}), items: [], ...more });

// ---- R47, R33: what a rule proposed ----
test("R47 the service compares proposal and press field by field, a list as a set", () => {
  expect([agrees({ units: ["b", "a"], n: 6 }, { units: ["a", "b"] }), agrees({ units: ["a"] }, { units: ["a", "b"] }), agrees({ verdict: "open" }, { verdict: "done" }), agrees({}, { grade: "4" })]).toEqual([true, false, false, false]);
  const homework = { do: "check_homework", homework: "h", all_done: true, not_done: [], done_percent: 100, grade: "3", blind: true }, has = { "homework:h": { state: "given" } };
  expect(one({ ...homework, rule: "all_done_a@1", proposed: { all_done: true, grade: "4" } }, "check_homework", { has })).toMatchObject({ rule: ref("proposing_rule", "all_done_a"), proposal_version: "all_done_a@1", agrees: false, proposed: '{"all_done":true,"grade":"4"}', blind: true, check: ref("homework_check", `q-${TAP}`), ...WHO });
  expect(said({ ...homework, rule: "all_done_a@1" }, { has })).toBe("proposal_missing");
  const judged = { do: "judge_item", attempt_item: "s|1", verdict: "done", solved_again: true };
  expect(one({ ...judged, decided: { ...decided, proposal_by: "code", proposal: "p", proposal_version: "done_all_solved@1", rule: "done_all_solved@1", proposed: { verdict: "done" } } }, "judge_item")).toMatchObject({ rule: ref("proposing_rule", "done_all_solved"), agrees: true });
  expect(said({ ...judged, decided: { ...decided, proposed: { verdict: "done" } } })).toBe("proposal_missing");
});

test("R47 one hidden case counts once, however many answers go with the section", () => {
  const p = { do: "judge_section", section_state: `${V}|Z|1`, verdict: "waived", on: "2027-01-11", with_items: ["s|1", "s|2"], decided: { ...decided, blind: true, proposal_by: "code", proposal: "p", proposal_version: "1", rule: "done_all_solved@1", proposed: { verdict: "done" } } };
  const has = { [`section_state:${V}|Z|1`]: {}, "attempt_item:s|1": {}, "attempt_item:s|2": {} };
  expect(made(p, { has }).map((a) => [a.action_type, a.parameters["blind"], a.parameters["rule"] !== undefined, a.parameters["proposal_by"]])).toEqual([["judge_item", false, false, "nobody"], ["judge_item", false, false, "nobody"], ["judge_section", true, true, "code"]]);
});

// ---- R34, R48, R49, R54: a text ----
const text = (more: Props = {}): Props => {
  const p = { do: "approve_text", decided, kind: "study_report", subject: V, student: V, day: "2027-01-11", recipient: "lms:report", base: "", content: { total: "A" }, decisions: ["d-1"], sittings: ["s1"], pages_shown: 2, ...more };
  return { digest: approvalDigest({ ...p, thing: "" } as never), ...p };
};
test("R48 a test behind the text that the page leaves out is refused, one more is taken, and all stand in what the text rests on", () => {
  expect(said(text(), { draft: { sittings: ["s1", "s2"] } })).toBe("sittings_not_named");
  expect(said(text({ sittings: ["s1", "s2"] }), { draft: { sittings: ["s1"] } })).toBe("approve_text");
  expect(said(text(), { draft: { decisions: ["d-1", "d-2"] } })).toBe("decisions_not_named");
  expect(one(text({ sittings: ["s1", "s2"], saw: { "sitting:s2": "old", "homework:gone": "" } }), "approve_text", { has: { "sitting:s1": {}, "sitting:s2": {} } })["uses"]).toEqual([{ type: "sitting", key: "s2", revision: "old" }, { type: "sitting", key: "s1", revision: "r-s1" }, { type: "lesson_decision", key: "d-1", revision: "" }]);
});
test("R49 fewer pages in sight than the view has: the button is off here too, after the stops", () => {
  expect([said(text({ pages_shown: 1 }), { draft: { pages: 2 } }), said(text(), { draft: { pages: 2 } }), said(text({ pages_shown: 1 }), { draft: { pages: 2, stops: ["total_missing"] } })]).toEqual(["page_not_shown", "approve_text", "total_missing"]);
});
test("R10 R56 the job comes from the view, and each batch names teacher and device", () => {
  const m = send(text(), { draft: { job: "week_list" } });
  expect(m).toMatchObject({ ok: true, batch: { agent: "t-1", session: "phone", request_id: TAP } });
  // Another name than that of the kind, or nobody would see where it came from.
  expect(one(text(), "approve_text", { draft: { job: "week_list" } })).toMatchObject({ kind: "study_report", job: "week_list", ...WHO });
});
test("R54 a text or a whole request beyond its bound is refused, with 4,000 bytes set aside for what he saw", () => {
  const long = (n: number) => said(text({ content: { a: "가".repeat(n) } }));
  expect([long(13_300), long(13_334)]).toEqual(["approve_text", "content_too_long"]);
  const many = (n: number, seen: Props[] = []) => said(text({ content: { a: "x".repeat(30_000) }, decisions: Array.from({ length: n }, (_, i) => `d-${i}`), decided: { ...decided, seen } }));
  expect([many(100), many(150)]).toEqual(["approve_text", "content_too_long"]);
  const week = (n: number) => said({ do: "write_cism", week: "2027-01-11", fields: Array.from({ length: n }, (_, i) => ({ field: `i_${i}`, before: "", proposal: "", text: "x".repeat(5_900), evidence: [] })) });
  expect([week(10), week(11)]).toEqual(["write_cism_week", "content_too_long"]);
});
test("R54 R62 a week rests on saved records and no other effect; only a record takes a notice along", () => {
  const uses = (kind: string, saw: Props, content: unknown = { total: "A" }) => (one(text({ kind, saw, content, decisions: [], sittings: [], ...(kind === "cism" ? { subject: "teacher:t-1", student: undefined } : {}) }), "approve_text", {
    has: { "effect:e-1": { kind: "daily_record", state: "confirmed" }, "effect:e-2": { kind: "print", state: "confirmed" }, "effect:e-3": { kind: "daily_record", state: "queued" }, "cism_week:t-1|2027-01-11": { fields: [] }, [`lesson_record:${V}|2027-01-11`]: { progress: "p" } } })["uses"] as { key: string }[]).map((u) => u.key);
  const saw = { "effect:e-1": "r-e-1", "effect:e-2": "r-e-2", "effect:e-3": "r-e-3", "reminder:n-1": "r-n-1", [`lesson_record:${V}|2027-01-11`]: "r" };
  expect([uses("cism", saw, { changes: [] }), uses("daily_record", saw, { progress: "- p", homework: "", lessonMemo: "" }), uses("study_report", saw)]).toEqual([["e-1"], ["n-1"], []]);
});
test("R54 a report, its message and a week name the newest save of the record they tell, whether or not the page did", () => {
  const asked: unknown[] = [], ask = { sql_records_saved: (a: Props) => { asked.push(a["records"]); return (a["records"] as string[]).includes(`${V}|2027-01-11`) ? [{ record: `${V}|2027-01-11`, key: "e-new", revision: "7" }] : []; } };
  const uses = (kind: string, more: Props = {}, saw: Props = {}) => one(text({ kind, saw, decisions: [], sittings: [], ...more }), "approve_text", { ask, has: { "cism_week:t-1|2027-01-11": { fields: [{ field: "i_1", before: "", text: "a", evidence: [`${V}|2027-01-11`] }] }, "effect:e-9": { kind: "daily_record", state: "confirmed", subject: V, day: "2027-01-11" }, [`lesson_record:${V}|2027-01-11`]: { progress: "p" } } })["uses"];
  const save = [{ type: "effect", key: "e-new", revision: "7" }], week = { subject: "teacher:t-1", student: undefined, content: { changes: [{ field: "i_1", before: "", after: "a", evidence: [`${V}|2027-01-11`] }] } };
  expect([uses("study_report"), uses("alimtalk", { content: { report: "1" } }), uses("cism", week), uses("cism", week, { "effect:e-9": "r" })]).toEqual([save, save, save, [{ type: "effect", key: "e-9", revision: "r" }]]);
  // A record is the text itself and rests on no save.
  expect(uses("daily_record", { content: { progress: "- p", homework: "", lessonMemo: "" } })).toEqual([]);
  expect(asked).toEqual([[`${V}|2027-01-11`], [`${V}|2027-01-11`], [`${V}|2027-01-11`]]);
});
test("R11 a press that replaces one which has ended is refused, not kept beside it", () => {
  const go = (state: string) => said(text({ replaces: "e-old", decisions: [], sittings: [] }), { has: { "effect:e-old": { kind: "study_report", subject: V, thing: "", day: "2027-01-11", state } } });
  expect(["confirmed", "refused", "cancelled", "replaced", "queued"].map(go)).toEqual(["replaces_other", "replaces_other", "replaces_other", "replaces_other", "replace_effect approve_text"]);
});

// ---- R42: corrections ----
test("R42 a check names the check that stands, needs a reason, and an unseen one is a question", () => {
  const p = { do: "check_homework", homework: "h", all_done: true, not_done: [], done_percent: 100, blind: false }, has = { "homework:h": { state: "checked", check: ref("homework_check", "q-1") } };
  expect(one({ ...p, correction: "typo", saw: { "homework:h": "r" } }, "check_homework", { has })).toMatchObject({ corrects: ref("homework_check", "q-1"), correction: "typo" });
  expect(one(p, "check_homework", { has })["corrects"]).toBeUndefined();
  expect([said({ ...p, correction: "typo", saw: {} }, { has }), said({ ...p, correction: "typo", saw: { "homework:h": "r" } }, { has: { "homework:h": { state: "given" } } })]).toEqual(["judged_already", "correction_of_nothing"]);
});
const row = (n: number, result: string, grading = "graded", mark = "") => ({ key: `s|${n}`, revision: "r", label: String(n), result, grading, mark, number: n });
const marks = (answers: Props[], more: Props = {}): Props => ({ do: "mark_answers", sitting: "s", answers, ...more });
test("R42 his marks are counted anew from the store: three wrong and two more are five, one corrected is four, and what the source only counted stays in", () => {
  const has = { "sitting:s": { items_wrong: 3, student: ref("student", V) } }, saw = { "sitting:s": "r-s" }, wrong = [row(1, "wrong"), row(2, "wrong"), row(3, "blank")];
  const n = (p: Props, stood: unknown[], unlisted = 0) => one(p, "mark_sitting", { has: { "sitting:s": { ...has["sitting:s"], wrong_unlisted: unlisted } }, ask: { sql_answers_of_sitting: stood } })["items_wrong"];
  expect(n(marks([{ attempt_item: "s|4", result: "wrong" }, { attempt_item: "s|5", result: "wrong" }]), [...wrong, row(4, "unread", "ungraded"), row(5, "unread", "ungraded")])).toBe(5);
  expect(n(marks([{ attempt_item: "s|4", result: "right" }], { correction: "typo", saw }), [...wrong, row(4, "wrong", "graded", "m-1"), row(5, "wrong", "graded", "m-2")])).toBe(4);
  expect(n(marks([{ attempt_item: "s|4", result: "blank" }]), [row(4, "unread", "ungraded")], 2)).toBe(3);
  const again = { has, ask: { sql_answers_of_sitting: [row(4, "wrong", "graded", "m-1"), row(5, "right", "graded")] } };
  expect(made(marks([{ attempt_item: "s|4", result: "right" }, { attempt_item: "s|5", result: "right" }], { correction: "new_fact", saw }), again)[0]!.parameters).toEqual({ this: ref("attempt_item", "s|4"), result: "right", mark: ref("answer_mark", `m-${TAP}.1`), corrects: ref("answer_mark", "m-1"), correction: "new_fact", ...WHO });
  expect([said(marks([{ attempt_item: "s|4", result: "right" }], { correction: "typo", saw: {} }), again), said(marks([{ attempt_item: "s|4", result: "wrong" }], { correction: "typo", saw }), again), said(marks([{ attempt_item: "x|1", result: "right" }]), again)]).toEqual(["judged_already", "nothing_changed", "attempt_item_missing"]);
});
const markPaper = (papers: string[], total: number, wrong: Props[], more: Props = {}): Props => ({ do: "mark_paper", papers, on: "2027-01-11", items_total: total, wrong: wrong.map((w) => ({ blank: false, ...w })), ...more });
test("R42 a marked paper corrected from {2, 5} to {2, 7}: 5 is right, 7 is new with a reason and names nothing, one sitting", () => {
  const has = { "paper:c": paper(V, { state: "marked", items: items("1", "2", "3", "4", "5", "6", "7") }), "sitting:own": { items_total: 7, items_wrong: 2 } }, ask = { sql_sittings_of_paper: [{ key: "own", revision: "r" }], sql_answers_of_sitting: [row(2, "wrong", "graded", "m-2"), row(5, "wrong", "graded", "m-5")] };
  const p = markPaper(["c"], 7, [{ number: 2 }, { number: 7 }], { correction: "typo", saw: { "sitting:own": "r-own" } }), all = made(p, { has, ask });
  expect(all.map((a) => a.action_type)).toEqual(["mark_answer", "mark_new_answer", "mark_sitting"]);
  expect(all.map((a) => a.parameters)).toMatchObject([{ this: ref("attempt_item", "s|5"), result: "right", corrects: ref("answer_mark", "m-5"), correction: "typo" }, { this: ref("attempt_item", "own|7"), item: ref("item", "7"), was: "right", correction: "typo" }, { items_wrong: 2 }]);
  expect(all[1]!.parameters["corrects"]).toBeUndefined();
  expect([said({ ...p, saw: {} }, { has, ask }), said(p, { has }), said({ ...p, wrong: [{ number: 2, blank: false }, { number: 5, blank: false }] }, { has, ask })]).toEqual(["judged_already", "correction_of_nothing", "nothing_changed"]);
});
test("R42 `unsolved` alone is corrected by a mark of its own, and the number of wrong ones stays; with another result it follows that mark", () => {
  const has = { "paper:c": paper(V, { kind: "exam", state: "marked", items: items("1", "2", "3") }), "sitting:own": { items_total: 3, items_wrong: 2 }, "attempt_item:s|2": { unsolved: false }, "attempt_item:s|3": { unsolved: true } };
  const ask = { sql_sittings_of_paper: [{ key: "own", revision: "r" }], sql_answers_of_sitting: [row(2, "wrong", "graded", "m-2"), row(3, "wrong", "graded", "m-3")] };
  const p = (two: Props, three: Props = { unsolved: true }) => made(markPaper(["c"], 3, [{ number: 2, ...two }, { number: 3, ...three }], { correction: "changed_mind", saw: { "sitting:own": "r-own" } }), { has, ask });
  expect(p({ unsolved: true })).toEqual([
    { request_id: "1", action_type: "mark_unsolved", expected: [{ id: ref("sitting", "own"), revision: "r-own" }], parameters: { this: ref("attempt_item", "s|2"), unsolved: true, mark: ref("answer_mark", `m-${TAP}.1`), corrects: ref("answer_mark", "m-2"), correction: "changed_mind", ...WHO } },
    { request_id: "2", action_type: "mark_sitting", parameters: { this: ref("sitting", "own"), items_wrong: 2 } },
  ] as never);
  expect(p({ blank: true, unsolved: true }).map((a) => [a.action_type, a.parameters["mark"], a.parameters["corrects"]])).toEqual([
    ["mark_answer", ref("answer_mark", `m-${TAP}.1`), ref("answer_mark", "m-2")], ["mark_unsolved", ref("answer_mark", `m-${TAP}.2`), ref("answer_mark", `m-${TAP}.1`)], ["mark_sitting", undefined, undefined]]);
  expect(said(markPaper(["c"], 3, [{ number: 2 }, { number: 3 }], { correction: "typo", saw: { "sitting:own": "r-own" } }), { has, ask })).toBe("nothing_changed");
});
test("R48 the last written answer that he checked on paper grades its test, and one more that waits keeps it open", () => {
  const has = { "sitting:s": { grading: "ungraded", student: ref("student", V), paper: ref("paper", "c"), wrong_unlisted: 1 }, "paper:c": paper(V, { state: "printed" }), "attempt_item:s|3": { sitting: ref("sitting", "s") }, "attempt_item:s|4": { sitting: ref("sitting", "s") }, [`section_state:${V}|Z|1`]: {} };
  const ask = { sql_answers_of_sitting: [row(1, "wrong"), row(3, "unread", "ungraded"), row(4, "unread", "ungraded")] };
  const judge = (verdict: string, ...with_items: string[]) => made({ do: "judge_section", section_state: `${V}|Z|1`, verdict, on: "2027-01-11", with_items, decided }, { has, ask });
  expect(judge("checked_on_paper", "s|3", "s|4").map((a) => a.action_type)).toEqual(["judge_item", "judge_item", "mark_sitting", "move_paper", "judge_section"]);
  expect(judge("checked_on_paper", "s|3", "s|4")[2]!.parameters).toEqual({ this: ref("sitting", "s"), items_wrong: 2 });
  expect([judge("checked_on_paper", "s|3"), judge("waived", "s|3", "s|4")].map((m) => m.map((a) => a.action_type).filter((t) => t === "mark_sitting"))).toEqual([[], []]);
  const one = said({ do: "judge_item", attempt_item: "s|4", verdict: "checked_on_paper", solved_again: false, decided }, { has, ask: { sql_answers_of_sitting: [row(1, "wrong"), row(3, "unread"), row(4, "unread", "ungraded")] } });
  expect(one).toBe("judge_item mark_sitting move_paper");
  // His mark afterwards is the first that says right or wrong, so it asks for no reason.
  expect(made(marks([{ attempt_item: "s|3", result: "right" }]), { has, ask: { sql_answers_of_sitting: [row(3, "unread")] } })[0]).toMatchObject({ action_type: "mark_answer", parameters: { result: "right" } });
});
test("R42 a clinic chosen anew takes its paper along while it is only chosen", () => {
  const p = { do: "choose_clinic", decided: { ...decided, supersedes: "d-old", correction: "changed_mind" }, student: V, kind: "similar_items", occasion: "book_or_lesson", title: "C", sources: [], items: ["1"], types: [], dropped: [], on: "2027-01-11" };
  const w = (props: Props, ask: Props = {}) => said(p, { has: { "item:1": {}, "paper:c-old": paper(V, props) }, ask });
  expect([w({}), w({ state: "waived" }), w({ state: "printed" }), w({}, { sql_papers_printed: 1 }), w({ state: "on_lms" }), w({ clinic_attempt: "a" }), w({}, { sql_effects_open: [{ kind: "clinic", thing: "c-old" }] })])
    .toEqual(["waive_paper choose_clinic", "choose_clinic", "printed_already", "printed_already", "paper_made_already", "paper_made_already", "paper_made_already"]);
});

// ---- R60: one sheet of several papers ----
const sheet = { "paper:a": paper(V, { items: items("1", "2", "3", "4", "5"), first_no: 1, section: ref("book_unit", "Z|1") }), "paper:b": paper(V, { items: items("6", "7", "8", "9"), first_no: 6 }), "paper:c": paper(V, { kind: "wrong_items", items: items("10", "11", "12", "13", "14", "15"), first_no: 10 }), "paper:dt": paper(V, { kind: "daily_test", items: items("1"), first_no: 3, section: ref("book_unit", "Z") }) };
test("R60 clinics of 5, 4 and 6 items: wrong 3, 7 and 14 lie in the first, the second and the third", () => {
  const all = made(markPaper(["a", "b", "c"], 15, [{ number: 3 }, { number: 7 }, { number: 14, blank: true }]), { has: sheet });
  expect(all.filter((a) => a.action_type === "record_sitting").map((a) => [a.parameters["this"], a.parameters["items_total"], a.parameters["items_wrong"], a.parameters["try_state"], a.parameters["section"]])).toEqual([
    [ref("sitting", `own:${TAP}.1`), 5, 1, "first", ref("book_unit", "Z|1")], [ref("sitting", `own:${TAP}.2`), 4, 1, "first", undefined], [ref("sitting", `own:${TAP}.3`), 6, 1, "later", undefined]]);
  expect(all.filter((a) => a.action_type === "mark_new_answer").map((a) => [a.parameters["this"], a.parameters["number"], a.parameters["label"], a.parameters["item"], a.parameters["result"], a.parameters["mark"]])).toEqual([
    [ref("attempt_item", `own:${TAP}.1|3`), 3, "3", ref("item", "3"), "wrong", ref("answer_mark", `m-${TAP}.1`)], [ref("attempt_item", `own:${TAP}.2|2`), 2, "7", ref("item", "7"), "wrong", ref("answer_mark", `m-${TAP}.2`)], [ref("attempt_item", `own:${TAP}.3|5`), 5, "14", ref("item", "14"), "blank", ref("answer_mark", `m-${TAP}.3`)]]);
  expect(all.find((a) => a.action_type === "mark_new_answer")!.parameters["section"]).toEqual(ref("book_unit", "Z|1"));
  expect(all.filter((a) => a.action_type === "move_paper")).toHaveLength(3);
});
test("R60 a daily test is marked by itself from 1, a number beyond the sheet or a wrong total is refused", () => {
  expect(made(markPaper(["dt"], 1, [{ number: 1 }]), { has: sheet })[0]!.parameters).toMatchObject({ kind: "daily_test", this: ref("sitting", `own:${TAP}`), section: ref("book_unit", "Z"), ...WHO });
  const w = (papers: string[], total: number, wrong: Props[] = [], has: Record<string, Props> = sheet) => said(markPaper(papers, total, wrong), { has });
  expect([w(["a", "dt"], 6), w(["dt", "b"], 5), w(["a", "b"], 9, [{ number: 10 }]), w(["a", "b"], 10), w(["a"], 5, [{ number: 2 }, { number: 2 }]), w(["b", "a"], 9), w(["a", "b"], 9, [], { ...sheet, "paper:b": paper(V, { items: items("6"), first_no: undefined }) }), w(["a"], 5, [{ number: 3, item: "4" }])])
    .toEqual(["sheet_incomplete", "sheet_incomplete", "counts_wrong", "counts_wrong", "counts_wrong", "sheet_incomplete", "sheet_incomplete", "counts_wrong"]);
  // Nobody read the items of this one: the total of the sheet tells its size, and the number stays without an item.
  expect(one(markPaper(["x"], 12, [{ number: 11 }]), "mark_new_answer", { has: { "paper:x": paper(V) } })["item"]).toBeUndefined();
});
test("R60 what was printed together is printed again together, a daily test is never part of it", () => {
  const print = (papers: string[], more: Props = {}): Props => { const p = { do: "request_effect", kind: "print", subject: V, student: V, thing: papers[0], papers, day: "2027-01-11", recipient: "printer:x", content: {}, base: "", sheets_total: 1, pages_shown: 1, ...more }; return { digest: approvalDigest(p as never), ...p }; };
  const has = { ...sheet, "print:e-1": { papers: ["a", "b", "c", "dt"].map((k) => ref("paper", k)) }, "paper:new": paper(V), "paper:other": paper(W) }, ask = { sql_board: ["a", "b", "c", "dt"].map((key) => ({ part: "paper", key, text: "e-1" })) };
  const w = (...papers: string[]) => said(print(papers), { has, ask });
  expect([w("a", "b", "c"), w("a", "b"), w("b"), w("c", "b", "a"), w("dt"), w("dt", "a", "b", "c", "new"), w("new"), w("new", "a", "b", "c"), w("a", "dt"), w("other")])
    .toEqual(["request_effect", "sheet_incomplete", "sheet_incomplete", "sheet_incomplete", "request_effect", "request_effect", "request_effect", "sheet_incomplete", "sheet_incomplete", "other_pupil"]);
  expect(one(print(["dt", "new"]), "request_effect", { has, ask })).toMatchObject({ papers: [ref("paper", "dt"), ref("paper", "new")], job: "print", ...WHO });
  expect(one(print(["dt"]), "request_effect", { has, ask })["paper"]).toBeUndefined();
  expect(said(print(["a", "b", "c"], { thing: "b" }), { has, ask })).toBe("thing_missing");
  // The board forgets a paper that is marked: then its last print or upload still tells its sheet.
  const later = said(print(["a"]), { has: { ...has, "effect:e-9": { papers: ["a", "b"].map((k) => ref("paper", k)) } }, ask: { sql_sheet_of_paper: (a: Props) => (a["paper"] === "a" ? [{ key: "e-9" }] : []) } });
  expect(later).toBe("sheet_incomplete");
});
test("R60 R64 take_out keeps what is left in its order; the last item, a foreign one and a daily test are refused", () => {
  const w = (p: Props, props: Props) => send({ do: "take_out", paper: "c", ...p }, { has: { "paper:c": paper(V, props), ...Object.fromEntries(["1", "2", "3"].map((k) => [`item:${k}`, {}])) } });
  const old = { items: items("1", "3"), dropped: items("2") };
  expect(w({ items: ["1", "3"], dropped: ["3"] }, old)).toMatchObject({ batch: { actions: [{ action_type: "fill_paper", parameters: { items: items("1"), dropped: items("2", "3") } }] } });
  expect(w({ items: ["1", "2", "3"], dropped: [] }, old)).toMatchObject({ batch: { actions: [{ parameters: { items: items("1", "2", "3"), dropped: [] } }] } });
  expect([w({ items: ["1"], dropped: ["1"] }, old), w({ items: ["1", "9"], dropped: [] }, old), w({ items: ["1"], dropped: ["2"] }, old), w({ items: ["1"], dropped: [] }, { kind: "daily_test" })].map((m) => (m.ok ? "" : m.code))).toEqual(["clinic_empty", "items_unknown", "items_unknown", "not_a_clinic"]);
});
test("R83 an exam goes on lying there until each of its pupils has marks or did not sit it", () => {
  const exam = paper(null, { kind: "exam", items: items("1"), pupils: [ref("student", V), ref("student", W)] }), mark = (student?: string) => markPaper(["x"], 1, [{ number: 1, unsolved: true }], student ? { student } : {});
  const w = (p: Props, more: Record<string, Props> = {}, ask: Props = {}) => said(p, { has: { "paper:x": exam, ...more }, ask });
  expect([w(mark(V)), w(mark(V), { [`left_out:exam_marks|x|${W}`]: { in_force: true } }), w(mark(V), { [`left_out:exam_marks|x|${W}`]: { in_force: false } }), w(mark("p-c")), w(mark())])
    .toEqual(["record_sitting mark_new_answer", "record_sitting mark_new_answer move_paper", "record_sitting mark_new_answer", "other_pupil", "paper_without_pupil"]);
  expect(w(mark(V), {}, { sql_sittings_of_paper: (a: Props) => (a["student"] === W ? [{ key: "s" }] : []) })).toBe("record_sitting mark_new_answer move_paper");
  expect(one(mark(V), "mark_new_answer", { has: { "paper:x": exam } })).toMatchObject({ unsolved: true });
  const left = (more: Props = {}, has: Record<string, Props> = {}, sat = 1) => said({ do: "leave_out", what: "exam_marks", object: `x|${W}`, on: "2027-01-11", in_force: true, ...more }, { has: { "paper:x": exam, ...has }, ask: { sql_graded_of_paper: sat, sql_sittings_of_paper: (a: Props) => (sat && a["student"] === V ? [{ key: "s" }] : []) } });
  expect([left(), left({ in_force: false })]).toEqual(["leave_out move_paper", "leave_out"]);
  // Nobody sat it: there is nothing marked, so it is let be and not called marked.
  expect(left({}, { [`left_out:exam_marks|x|${V}`]: { in_force: true } }, 0)).toBe("leave_out waive_paper");
});

// ---- R63, R65, R66: what stands before it ----
test("R63 items he was shown go in before the choice, their type once; one that was never shown stays unknown", () => {
  const shown = (item: string): ShownItem => ({ item, label: `i${item}`, written: false, unit: "Z|1", type: { key: "t", label: "T", unit: "gone" }, difficulty: 2 });
  const p = { do: "choose_clinic", decided, student: V, kind: "similar_items", occasion: "book_or_lesson", title: "C", sources: ["s1", "s2"], items: ["1", "2", "3"], types: [], dropped: ["4"], on: "2027-01-11" };
  const all = made(p, { has: { "item:3": {}, "book_unit:Z|1": { level: "section", parent: ref("book_unit", "Z") }, "book_unit:Z|2": { level: "section", parent: ref("book_unit", "Z") }, "sitting:s1": { section: ref("book_unit", "Z|1") }, "sitting:s2": { section: ref("book_unit", "Z|2") } }, shown: { "1": shown("1"), "4": shown("4") } });
  expect(all.map((a) => [a.action_type, (a.parameters["this"] as { native_key: string }).native_key])).toEqual([["record_item_type", "t"], ["record_item", "1"], ["record_item", "4"], ["choose_clinic", `d-${TAP}`]]);
  expect([all[0]!.parameters["unit"], all[1]!.parameters["unit"], all[3]!.parameters["section"]]).toEqual([undefined, ref("book_unit", "Z|1"), ref("book_unit", "Z")]);
});
test("R63 a section that nobody opened gets its state first; one of a book the pupil never had is refused", () => {
  const p = { do: "judge_section", decided, section_state: `${V}|Z|1|2`, verdict: "checked_on_paper", on: "2027-01-11", with_items: [] }, has = { [`student:${V}`]: {}, "book_unit:Z|1|2": { edition: ref("book_edition", "Z") } };
  expect(made(p, { has: { ...has, [`student_book:${V}|Z`]: {} } })[0]).toMatchObject({ action_type: "open_section", parameters: { this: ref("section_state", `${V}|Z|1|2`), student: ref("student", V), section: ref("book_unit", "Z|1|2") } });
  expect([said(p, { has }), said(p, { has: { ...has, [`section_state:${V}|Z|1|2`]: {} } })]).toEqual(["unit_of_other_book", "judge_section"]);
});
test("R65 a pupil taken in by name gets his number and stays one pupil; a known one is refused, another one is taken", () => {
  const p = { do: "take_in", name: "Nova", class_label: "A", part: 1, weekdays: ["mon"], from_on: "2027-01-18" }, there = { sql_students: [{ name: "Nova " }] };
  const all = made(p), key = pupilKeyOf(TAP);
  expect(all.map((a) => a.action_type)).toEqual(["register_student", "enroll_student"]);
  expect([all[0]!.parameters, all[1]!.parameters]).toMatchObject([{ student: ref("student", key), name: "Nova", status: "onboarding" }, { this: ref("enrollment", `${key}|t-1|2027-01-18`), student: ref("student", key) }]);
  expect([said(p, { ask: there }), said({ ...p, another: true }, { ask: there }), said({ ...p, another: true, lms: "9" }, { ask: { sql_student_by_alias: [{ key: W }] } })]).toEqual(["student_known_already", "register_student enroll_student", "student_known_already"]);
  const number = { ...p, student: V, lms: "9" }, has = { [`student:${V}`]: { slug: "old", status: "paused" } };
  expect(made(number, { has })).toMatchObject([{ action_type: "register_student", parameters: { student: ref("student", V), slug: "old", status: "paused", student_id: "9" } }]);
  expect([said(number, { has: { [`student:${V}`]: { student_id: "8" } } }), said(number, { has, ask: { sql_student_by_alias: [{ key: W }] } }), said(number)]).toEqual(["student_known_already", "student_known_already", "student_missing"]);
});
test("R65 a pupil who is known comes back or changes part and weekdays by a press of his card, and no time in a class is rewritten", () => {
  const p = { do: "join_class", student: V, class_label: "B", part: 2, weekdays: ["wed"], from_on: "2027-01-18" }, old = `${V}|t-1|2026-09-01`, pupil = (status: string) => ({ [`student:${V}`]: { slug: "old", status } });
  const at = (props: Props = {}) => ({ [`enrollment:${old}`]: { student: ref("student", V), teacher: ref("teacher", "t-1"), ...props } }), board = { sql_board: [{ part: "class", key: old, about: "t-1" }] }, saw = { [`enrollment:${old}`]: `r-${old}`, [`student:${V}`]: `r-${V}` };
  // Left before: the same pupil, on the lists again, and in the class from that day on.
  expect(made(p, { has: pupil("archived") })).toMatchObject([{ action_type: "register_student", parameters: { student: ref("student", V), slug: "old", status: "onboarding" } }, { action_type: "enroll_student", parameters: { this: ref("enrollment", `${V}|t-1|2027-01-18`), part: 2, weekdays: ["wed"] } }]);
  expect(said(p, { has: { ...pupil("active"), ...at({ until_on: "2027-01-12" }) }, ask: board })).toBe("enroll_student");
  // In a class now: which one gives way he names, and it ends the day before.
  expect(said(p, { has: { ...pupil("active"), ...at() }, ask: board })).toBe("in_class_already");
  expect(made({ ...p, ends: old, saw }, { has: { ...pupil("active"), ...at() }, ask: board })).toMatchObject([{ action_type: "end_enrollment", parameters: { this: ref("enrollment", old), until_on: "2027-01-17" } }, { action_type: "enroll_student" }]);
  // One that has yet to begin is no class of now: what he must do is to end it first, and the words say so.
  const later = { [`enrollment:${V}|t-1|2027-03-01`]: { student: ref("student", V), teacher: ref("teacher", "t-1"), from_on: "2027-03-01" } }, both = { sql_board: [{ part: "class", key: old, about: "t-1" }, { part: "class", key: `${V}|t-1|2027-03-01`, about: "t-1" }] };
  expect([said({ ...p, ends: old, saw }, { has: { ...pupil("active"), ...at({ from_on: "2026-09-01" }), ...later }, ask: both }), said(p, { has: { ...pupil("active"), ...at({ from_on: "2026-09-01" }), ...later }, ask: both })]).toEqual(["class_begins_later", "in_class_already"]);
  expect([said({ ...p, ends: old, saw: { [`student:${V}`]: `r-${V}` } }, { has: { ...pupil("active"), ...at() }, ask: board }), said({ ...p, ends: old, saw }, { has: { ...pupil("active"), ...at({ student: ref("student", W) }) } }), said({ ...p, ends: old, saw }, { has: { ...pupil("active"), ...at({ teacher: ref("teacher", "t-2") }) } }), said(p)]).toEqual(["revision_conflict", "other_pupil", "not_yours", "student_missing"]);
});
test("R65 a daily test that is still out is not taken twice; its number is kept at the unit for all", () => {
  const p = { do: "take_test", student: V, unit: "Z", level: "advanced", number: "77", title: "T", on: "2027-01-11" }, own = { [`student_book:${V}|Z`]: { state: "in_use" } }, out = { ask: { sql_board: [{ part: "paper", key: "c", kind: "daily_test" }] } };
  const w = (level: string) => said(p, { has: { "paper:c": { section: ref("book_unit", "Z"), level }, "book_unit:Z": { edition: ref("book_edition", "Z") }, ...own }, ...out });
  expect([w("advanced"), w("basic"), said(p, { has: { "book_unit:Z": { edition: ref("book_edition", "Z"), daily_advanced: "77" }, ...own } })]).toEqual(["test_open_already", "register_paper note_daily_papers", "register_paper"]);
  expect(one(p, "note_daily_papers", { has: { "book_unit:Z": { edition: ref("book_edition", "Z") }, ...own } })).toEqual({ this: ref("book_unit", "Z"), daily_advanced: "77" });
});
test("R35 only a clinic may be there without a number", () => {
  const w = (kind: string, more: Props = {}) => { const m = send({ do: "his_word", effect: "e", happened: true, ...more }, { has: { "effect:e": { kind, state: "uncertain", ask_him: true, uses: [], yes_at: NOW } } }); return m.ok || m.code !== "number_missing" ? "asked on" : m.code; };
  expect([w("clinic"), w("exam_paper"), w("exam_paper", { no_number: true })]).toEqual(["number_missing", "number_missing", "number_missing"]);
  expect([w("cism"), w("clinic", { happened: false }), w("clinic", { no_number: true }), w("exam_paper", { number: "91" })]).toEqual(["asked on", "asked on", "asked on", "asked on"]);
});

// ---- The rest of the new presses ----
test("R66 a book of his own stands before the pupil's; a result without a form gets its talk first", () => {
  expect(made({ do: "begin_book", student: V, own: { title: "Sheets", page: 4 }, role: "extra", on: "2027-01-11" }).map((a) => [a.action_type, (a.parameters["this"] as { native_key: string }).native_key])).toEqual([["record_book", `own:${TAP}`], ["record_edition", `own:${TAP}`], ["record_unit", `own:${TAP}`], ["give_book", `${V}|own:${TAP}`]]);
  const talk = (step: string, status?: string, more: Props = {}) => said({ do: "keep_counselling", student: V, day: "2027-01-12", step, text: "t", left: ["x", "y"], promise: { text: "z", due: "2027-01-18" }, closes: ["n-0"], ...more }, { has: { ...(status ? { [`counseling:${V}|2027-01-12`]: { status } } : {}), "reminder:n-0": { student: ref("student", V) }, "reminder:n-w": { student: ref("student", W) } } });
  expect(talk("result")).toBe("prepare_counseling record_counseling open_reminder open_reminder open_reminder close_reminder");
  expect([talk("prepare", "prepared"), talk("prepare", "closed"), talk("result", "closed"), talk("close", "prepared"), talk("result", "held", { closes: ["n-w"] })]).toEqual(["exists_already", "counselling_closed", "counselling_closed", "not_held", "other_pupil"]);
  const lines = made({ do: "keep_counselling", student: V, day: "2027-01-12", step: "result", text: "t", left: ["x"], promise: { text: "z", due: "2027-01-18" }, closes: [] }).filter((a) => a.action_type === "open_reminder").map((a) => a.parameters);
  expect(lines).toMatchObject([{ reminder: ref("reminder", `n-${TAP}.1`), text: "x", lesson_date: "2027-01-12" }, { reminder: ref("reminder", `n-${TAP}.2`), text: "z", due: "2027-01-18" }]);
  expect(lines[0]!["due"]).toBeUndefined();
});
test("R23 each press that writes over an object asks when it is there and he did not see it, whether the page says so or says nothing", () => {
  const day = "2027-01-11", presses: [string, Props, Props?][] = [
    [`lesson_record:${V}|${day}`, { do: "write_record", student: V, day, text: { progress: "x" } }], [`lesson_record:${V}|${day}`, { do: "not_here", student: V, day, here: true }],
    [`lesson_record:${V}|${day}`, { do: "keep_there", what: "lesson_record", object: `${V}|${day}`, digest: "a".repeat(64) }], [`cism_week:t-1|${day}`, { do: "write_cism", week: day, fields: [] }],
    ["exam_slot:c|3", { do: "set_exam_slot", paper: "c", number: 3, candidates: [] }], [`calendar_day:${day}|all`, { do: "set_day", day, kind: "closed", label: "Closed" }], [`calendar_day:${day}|${V}`, { do: "set_day", day, kind: "as_usual", label: "Usual", student: V }],
    [`left_out:message|${V}|${day}`, { do: "leave_out", what: "message", object: `${V}|${day}`, student: V, on: day, in_force: true }], [`book_report:${V}|Z`, { do: "check_book_report", student_book: `${V}|Z`, missing: [] }],
    ["paper:c", { do: "call_marked", paper: "c", why: "not_entered" }, { state: "printed" }], ["stuck_point:k", { do: "ask_stuck", stuck_point: "k", level: "partly", ask_on: day }], ["enrollment:e", { do: "end_class", enrollment: "e", until_on: day }],
    [`photo:${"a".repeat(64)}`, { do: "keep_photo", kind: "other", digest: "a".repeat(64) }], ["student_book:b", { do: "choose_next", decided, student_book: "b", unit: "Z", for_on: day }], ["effect_gate:clinic", { do: "name_first", kind: "clinic", subject: V }], [`counseling:${V}|${day}`, { do: "keep_counselling", student: V, day, step: "result", text: "t", left: [], closes: [] }, { status: "held", result: "older" }],
  ];
  for (const [id, p, props = {}] of presses) {
    const key = id.slice(id.indexOf(":") + 1), there = () => ({ digest: "a".repeat(64), fields: {} }), has = { [`student_book:${V}|Z`]: { student: ref("student", V) } };
    const now = (saw: Props, stands: boolean) => { const got = said({ ...p, saw }, { there, has: { ...has, ...(stands ? { [id]: props } : {}) } }); return got === "revision_conflict" ? got : got.includes("_missing") ? got : "goes"; };
    expect([id, now({}, true), now({ [id]: "" }, true), now({ [id]: `r-${key}` }, true), now({}, false), now({ [id]: "" }, false)]).toEqual([id, "revision_conflict", "revision_conflict", "goes", "goes", "goes"]);
    expect(writesOver(parsed(p), "t-1")).toContain(id);
  }
  // Whatever writes over something in the store is in the list, or keeps a fact that has no word of his.
  const upserts = Object.entries(actions).filter(([, a]) => a.rules.some((r) => typeof r === "object" && r !== null && "create_or_modify_object" in r)).map(([n]) => n);
  expect(upserts.sort()).toEqual(["draft_book_report", "give_book", "leave_out", "name_first", "record_item", "record_item_type", "record_teacher", "set_calendar_day", "set_exam_slot", "write_cism_week", "write_record"]);
});
test("R23 the same photo with the same content is kept without a question whatever the page knew of its revision; another kind, pupil or book asks", () => {
  const digest = "a".repeat(64), id = `photo:${digest}`;
  const existing = { [id]: { kind: "marked_sheet", student: ref("student", V), digest, file: "aa/a", seen: true } };
  const same = { do: "keep_photo", kind: "marked_sheet", student: V, digest };
  for (const saw of [{}, { [id]: "" }, { [id]: "r-stale" }]) {
    const made = fromPress(parsed({ ...same, saw }), { ...context({ has: existing }), teacher: "t-1" });
    expect(made.ok).toBe(true);
    if (made.ok) expect(made.batch.actions[0]!.expected).toBeUndefined();
  }
  const book = { [id]: { kind: "contents_page", edition: ref("book_edition", "ZZ01"), digest, file: "aa/a", seen: false } };
  for (const [has, changed] of [
    [existing, { ...same, kind: "other", student: undefined }],
    [existing, { ...same, student: W }],
    [book, { do: "keep_photo", kind: "contents_page", edition: "ZZ02", digest }],
  ] as const) {
    expect([said({ ...changed, saw: {} }, { has }), said({ ...changed, saw: { [id]: "" } }, { has })]).toEqual(["revision_conflict", "revision_conflict"]);
    expect(said({ ...changed, saw: { [id]: `r-${digest}` } }, { has })).toBe("keep_photo_again");
  }
});
test("R23 what a page typed twice while it was offline does not ask him about his own words", () => {
  const id = `lesson_record:${V}|2027-01-11`, tap = (n: number, saw: Props) => parsed({ do: "write_record", student: V, day: "2027-01-11", text: { progress: String(n) }, tap: `tap-offline-${n}`, saw });
  const [a, b, c] = [tap(1, { [id]: "" }), tap(2, { [id]: "" }), tap(3, { [id]: "" })];
  const b2 = afterOwn(b!, a!, { [id]: "r1" }), c2 = afterOwn(afterOwn(c!, a!, { [id]: "r1" }), b2, { [id]: "r2" });
  expect([b2.saw, c2.saw]).toEqual([{ [id]: "r1" }, { [id]: "r2" }]);
  // One that saw something else is a page that slept, and what it did not name stays unnamed.
  // The phone's word is no word of the PC, however the service holds the two.
  expect(afterOwn({ ...tap(6, { [id]: "" }), device: "pc" }, a!, { [id]: "r1" }).saw).toEqual({ [id]: "" });
  expect([afterOwn(tap(4, { [id]: "r0" }), a!, { [id]: "r1" }).saw, afterOwn(tap(5, {}), a!, { [id]: "r1" }).saw]).toEqual([{ [id]: "r0" }, {}]);
});
test("R23 the chain of his own presses is carried over the calls: it is made from the presses as they were sent, and changes none of them", () => {
  const id = `lesson_record:${V}|2027-01-11`, tap = (n: number, device = "phone") => parsed({ do: "write_record", student: V, day: "2027-01-11", text: { progress: String(n) }, tap: `tap-offline-${n}`, saw: { [id]: "" }, device });
  const kept = Array.from({ length: 8 }, (_, i) => ({ press: tap(i + 1), revisions: { [id]: `r${i + 1}` } })), ninth = tap(9), before = JSON.stringify([kept, ninth]);
  expect([afterKept(ninth, kept).saw, afterKept(tap(10, "pc"), kept).saw]).toEqual([{ [id]: "r8" }, { [id]: "" }]);
  expect(JSON.stringify([kept, ninth])).toBe(before);
});
test("R16 not here keeps attendance and reason and excuses the homework; here again takes both back, and the check that follows is no correction", () => {
  const p = (more: Props) => ({ do: "not_here", student: V, day: "2027-01-11", here: false, reason: "ill", homework: "h", saw: { "homework:h": "r" }, ...more }), w = (state: string, check?: string) => ({ has: { "homework:h": { state, ...(check ? { check: ref("homework_check", check) } : {}) } } });
  expect(made(p({}), w("given"))).toMatchObject([{ action_type: "write_record", parameters: { attendance: "N", absent_reason: "ill", version: 1 } }, { action_type: "check_homework", parameters: { state: "excused", absent_reason: "ill" } }]);
  const here = (more: Props = {}) => p({ here: true, reason: undefined, ...more });
  expect(made(here(), w("excused", "q-1"))).toMatchObject([{ action_type: "write_record", parameters: { attendance: "Y", absent_reason: "" } },
    { action_type: "give_homework_back", parameters: { this: ref("homework", "h"), check: ref("homework_check", `q-${TAP}`), corrects: ref("homework_check", "q-1"), correction: "new_fact", ...WHO } }]);
  // What he checked meanwhile stays checked, and an excuse that he has not seen is a question.
  expect([said(here(), w("checked", "q-2")), said(here({ saw: {} }), w("excused", "q-1"))]).toEqual(["write_record", "judged_already"]);
  const check = { do: "check_homework", homework: "h", all_done: true, not_done: [], done_percent: 100, blind: false };
  expect(one(check, "check_homework", w("given", "q-back"))).toMatchObject({ corrects: ref("homework_check", "q-back") });
  expect(one(check, "check_homework", w("given", "q-back"))["correction"]).toBeUndefined();
  expect(one(p({}), "check_homework", w("given", "q-back"))).toMatchObject({ state: "excused", corrects: ref("homework_check", "q-back") });
  expect(said({ do: "check_homework", homework: "h", all_done: true, not_done: [], done_percent: 100, blind: false, correction: "new_fact", saw: { "homework:h": "r" } }, w("excused", "q-1"))).toBe("check_homework");
  expect([said(p({}), w("checked", "q-1")), said(p({ saw: {} }), w("checked", "q-1")), said(p({ reason: undefined }), w("given"))]).toEqual(["write_record check_homework", "judged_already", "excuse_missing"]);
});
test("R66 the text that stands there is kept whole, and another one than he was shown is refused", () => {
  const there = () => ({ digest: "a".repeat(64), fields: { progress: "there" } }), p = { do: "keep_there", what: "lesson_record", object: `${V}|2027-01-11`, digest: "a".repeat(64), saw: { [`lesson_record:${V}|2027-01-11`]: "r" } }, has = { [`lesson_record:${V}|2027-01-11`]: { version: 2, state: "approved", attendance: "Y", lesson_memo: "ours" } };
  expect(made(p, { there, has })).toMatchObject([{ action_type: "write_record", parameters: { progress: "there", lesson_memo: "", attendance: "", version: 3 } }, { action_type: "settle_record", parameters: { state: "on_lms" } }]);
  expect([said(p), said({ ...p, digest: "b".repeat(64) }, { there }), said({ ...p, what: "cism_week", object: "t-2|2027-01-11" }, { there })]).toEqual(["read_failed", "plan_differs", "not_yours"]);
});
test("R56 a stuck point and an outcome kept late name teacher, device and the time of the tap", () => {
  expect(one({ do: "note_stuck", student: V, concept: "c", level: "nothing", on: "2027-01-11", ask_on: "2027-01-18", ask_unit: "Z" }, "record_stuck_point", { has: { "book_unit:Z": { edition: ref("book_edition", "Z") }, [`student_book:${V}|Z`]: { state: "in_use" } } })).toMatchObject({ ...WHO, ask_unit: ref("book_unit", "Z") });
  expect(one({ do: "record_outcome", decision: "d-1", verdict: "held", evidence: [], excused: false }, "record_outcome")).toMatchObject(WHO);
  expect(one({ do: "keep_note", kind: "thought", way: "typed", text: "t", unit: "Z" }, "keep_field_note")).toMatchObject({ teacher: WHO.teacher, device: "phone", unit: ref("book_unit", "Z") });
});
test("R55 a second word on an outcome names the one that stands, and a second check its check", () => {
  const find = (t: string, k: string) => ({ "lesson_decision:d-1": { decided_at: "2027-01-10T01:00:00Z" }, "outcome:o-1": { verdict: "held", device: "pc", tapped_at: NOW }, "homework:h": { state: "checked", decision: ref("lesson_decision", "d-1"), check: ref("homework_check", "q-1") }, "homework_check:q-1": { grade: "3", device: "phone", tapped_at: NOW } } as Record<string, Props>)[`${t}:${k}`];
  const f = (t: string, k: string) => { const props = find(t, k); return props ? { key: k, revision: `r-${k}`, props } : null; };
  const again = parsed({ do: "record_outcome", decision: "d-1", verdict: "not_held", evidence: [], excused: false });
  expect(whatStandsThere(again, { teacher: "t-1", find: f, ask: (fn) => (fn === "sql_week" ? [{ key: "d-1", outcome: "o-1" }] : []) }, null)).toEqual([{ object: "outcome:o-1", revision: "r-o-1", label: "held", at: NOW, device: "pc" }]);
  const check = parsed({ do: "check_homework", homework: "h", all_done: true, not_done: [], done_percent: 100, blind: false, saw: { "homework:h": "r-h" } });
  expect(whatStandsThere(check, { teacher: "t-1", find: f, ask: () => [] }, null)).toMatchObject([{ object: "homework:h", at: NOW, device: "phone" }, { object: "lesson_decision:d-1" }, { object: "homework_check:q-1", label: "3" }]);
  expect(answerTo(TAP, { ok: false, item: 0, code: "submission_criteria", failed: ["judged_already"] }, 1)).toMatchObject({ is: "question", code: "judged_since" });
});
test("R59 what will not be done is said once, taken back by the same key, and a paper is waived with it", () => {
  const p = (more: Props) => ({ do: "leave_out", what: "message", object: `${V}|2027-01-11`, student: V, on: "2027-01-11", in_force: true, ...more });
  expect(one(p({}), "leave_out")).toEqual({ this: ref("left_out", `message|${V}|2027-01-11`), what: "message", object: `${V}|2027-01-11`, student: ref("student", V), on_day: "2027-01-11", in_force: true, ...WHO });
  const of = (state: string, more: Props = {}) => said(p({ what: "paper", object: "c", ...more }), { has: { "paper:c": { state } } });
  expect([of("printed"), of("waived"), of("marked"), of("waived", { in_force: false })]).toEqual(["leave_out waive_paper", "leave_out", "not_backwards", "not_backwards"]);
  // A page that does not say which paper it saw is asked, though the word itself is new.
  expect(of("printed", { saw: {} })).toBe("revision_conflict");
});
test("R17 R53 a kind is opened for one subject and for all, a restore is looked at", () => {
  expect(one({ do: "name_first", kind: "clinic", subject: V }, "name_first")).toEqual({ this: ref("effect_gate", "clinic"), kind: "clinic", subject: V, teacher: WHO.teacher });
  expect([said({ do: "open_kind", kind: "clinic" }), said({ do: "see_restore", restore: "r-1" }), one({ do: "start_rule", rule: "all_done_a@1" }, "start_rule")]).toEqual(["open_kind", "see_restore", { this: ref("proposing_rule", "all_done_a") }]);
});

test("R36 a clinic of more items than one paper takes is refused by its own code, not as a message nobody can read", () => {
  const some = (n: number, from = 0) => Array.from({ length: n }, (_, i) => String(from + i));
  const p = { do: "choose_clinic", decided, student: V, kind: "wrong_items", occasion: "book_or_lesson", title: "C", sources: [], items: ["1"], types: [], dropped: [], on: "2027-01-11" };
  expect(CLINIC_ITEMS).toBe(200);
  expect([said({ ...p, items: some(201) }), said({ ...p, items: some(356) }), said({ ...p, dropped: some(201, 500) })]).toEqual(["clinic_too_large", "clinic_too_large", "clinic_too_large"]);
  // With 200 it goes on to the next question: whether the store or the service knows these items.
  expect(said({ ...p, items: some(200) })).not.toBe("clinic_too_large");
});
