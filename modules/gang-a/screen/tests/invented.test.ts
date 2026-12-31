import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { EFFECT_RULES } from "../../contract/effect/rules.ts";
import { TEACHER } from "../../contract/invented/class.ts";
import { DAY, type DayStep } from "../../contract/invented/day.ts";
import { complete, NOTHING_READ } from "../../contract/invented/play.ts";
import type { PressAnswer } from "../../contract/messages/api.ts";
import { press as pressForm, type Press } from "../../contract/messages/press.ts";
import { writesOver } from "../../contract/messages/saw.ts";
import { rulesToRegister } from "../../contract/rules/propose.ts";
import { answerTo, fromPress } from "../../contract/store/from-press.ts";
import { freshStore, inventedBoard, rowsOf } from "../invented/make.ts";
import { InventedClass } from "../transport/invented.ts";

const noJob = (): never => { throw new Error("no job here"); };
const NOW = "2027-01-11T09:30:00Z";
export const pair = () => {
  const store = freshStore();
  // The rules that propose are known before the first press: the service sees to that at its start (contract R47).
  store.batch({ request_id: "rules", actions: rulesToRegister(() => null).map((a, i) => ({ ...a, request_id: String(i + 1) })) }, NOW);
  const page = new InventedClass(inventedBoard(), noJob, () => NOW);
  const real = (p: Press): PressAnswer => {
    const made = fromPress(p, { teacher: TEACHER, now: NOW, find: (t, k) => store.get(t, k), ...NOTHING_READ, ask: (fn, args) => store.fn(fn, args), ruleOf: (k) => EFFECT_RULES[k as keyof typeof EFFECT_RULES], draft: () => null });
    return answerTo(p.tap, made.ok ? store.batch(made.batch, NOW) : made, 1);
  };
  return { store, page, real };
};
const short = (a: PressAnswer): string => a.is + ("code" in a ? ` ${a.code}` : "") + (a.is === "kept" && a.again ? " again" : "");
/** What the board says, without revisions, which each side counts in its own way. */
const plain = (rows: readonly { part: string; key: string; state: string; text: string; day: string }[]): string[] => rows.filter((r) => r.part === "item" || r.part === "section").map((r) => `${r.part} ${r.key} ${r.state} ${r.part === "section" ? `${r.text} ${r.day}` : ""}`).sort();

const onBoard = async (page: InventedClass, id: string): Promise<string> => { if (id.startsWith("sitting:")) return page.revisionOf(id); for (const part of [1, 2] as const) { const r = (await page.board(part)).rows.find((x) => `${x.part === "item" ? "attempt_item" : "section_state"}:${x.key}` === id); if (r) return r.revision; } return ""; };

test("S2 the invented board is what the store of the contract answers", () => {
  expect(JSON.parse(readFileSync(join(import.meta.dir, "../invented/board.json"), "utf8"))).toEqual(inventedBoard());
});

test("S3 every verdict and mark of the invented day gets the same answer here as from the store, and leaves the same board", async () => {
  const { store, page, real } = pair();
  const steps = DAY.filter((s): s is Extract<DayStep, { by: "teacher" }> => s.by === "teacher" && ["judge_section", "judge_item", "mark_answers"].includes(s.press.do));
  expect(steps.length).toBeGreaterThan(9);
  const pageRevision = (id: string): Promise<string> => onBoard(page, id), sees = (s: (typeof steps)[number]): string[] => [...s.sees, ...writesOver(s.press as Press, TEACHER)];
  const morning = { store: new Map<string, string>(), page: new Map<string, string>() };
  for (const s of steps) for (const id of sees(s)) if (!morning.store.has(id)) { const cut = id.indexOf(":"); morning.store.set(id, store.get(id.slice(0, cut), id.slice(cut + 1))?.revision ?? ""); morning.page.set(id, await pageRevision(id)); }
  const sent = new Map<string, [Press, Press]>();
  for (const s of steps) {
    const now = new Map<string, string>();
    for (const id of sees(s)) now.set(id, await pageRevision(id));
    const [forStore, forPage] = sent.get(s.press.tap) ?? [complete(s, (id) => { const cut = id.indexOf(":"); return s.old ? morning.store.get(id)! : store.get(id.slice(0, cut), id.slice(cut + 1))?.revision ?? ""; }), complete(s, (id) => (s.old ? morning.page : now).get(id) ?? "")];
    sent.set(s.press.tap, [forStore, forPage]);
    const a = real(forStore), b = page.answer(forPage);
    expect({ why: s.why, answer: short(b) }).toEqual({ why: s.why, answer: short(a) });
    expect(short(b).startsWith(s.gives.is + (s.gives.code ? ` ${s.gives.code}` : ""))).toBe(true);
    for (const part of [1, 2] as const) expect(plain((await page.board(part)).rows)).toEqual(plain(rowsOf(store, part)));
  }
});

test("S4 the refusals of the store are the refusals here", async () => {
  const decided = { proposal_by: "nobody" as const, seen: [], options: ["done"], blind: false, on_paper_first: false, expected: "it holds", check_on: "2027-02-22" };
  const base = { at: NOW, device: "pc" as const, saw: {}, decided };
  const section = "p-invented-3|ZZ01|12|1", item = "lms:910000000003|7";
  const { check_on: _later, ...unchecked } = decided;
  const cases: Press[] = [
    { ...base, do: "judge_item", tap: "case-no-check", attempt_item: item, verdict: "waived", solved_again: false, decided: unchecked },
    { ...base, do: "judge_item", tap: "case-unmarked", attempt_item: item, verdict: "done", solved_again: true },
    { ...base, do: "judge_item", tap: "case-not-again", attempt_item: "lms:910000000003|3", verdict: "done", solved_again: false },
    { ...base, do: "judge_item", tap: "case-nothing", attempt_item: "lms:910000000003|99", verdict: "waived", solved_again: false },
    { ...base, do: "judge_section", tap: "case-open", section_state: section, verdict: "done", on: "2027-01-11", with_items: [] },
    { ...base, do: "judge_section", tap: "case-no-item", section_state: section, verdict: "waived", on: "2027-01-11", with_items: ["lms:1|1"] },
    { ...base, do: "judge_section", tap: "case-no-name", section_state: "p-invented-1|ZZ01|11|1", verdict: "open", on: "2027-01-11", with_items: [] },
    { ...base, do: "judge_section", tap: "case-forgot", section_state: section, verdict: "waived", on: "2027-01-11", with_items: ["lms:910000000005|5", "lms:910000000006|1"] },
    { ...base, do: "judge_item", tap: "case-saw-nothing", attempt_item: item, verdict: "waived", solved_again: false, saw: { [`attempt_item:${item}`]: "" } },
    { ...base, do: "judge_section", tap: "case-waive", section_state: section, verdict: "waived", on: "2027-01-11", with_items: ["lms:910000000005|5", "lms:910000000006|1"] },
    { ...base, do: "judge_section", tap: "case-back", section_state: section, verdict: "open", on: "2027-01-11", with_items: ["lms:910000000005|5", "lms:910000000006|1"], decided: { ...decided, supersedes: "d-case-waive", correction: "typo" } },
    { ...base, do: "judge_section", tap: "case-old-name", section_state: section, verdict: "waived", on: "2027-01-11", with_items: [], decided: { ...decided, supersedes: "d-case-waive", correction: "typo" } },
  ];
  const { store, page, real } = pair(), left = new Map<string, string>(), got: [string, string, string][] = [];
  for (const c of cases) {
    // Each side counts its revisions in its own way. What has left the board the page knows by the answer to its own press.
    const names = c.tap === "case-forgot" ? [] : writesOver(c, TEACHER), inStore = (id: string): string => store.get(id.slice(0, id.indexOf(":")), id.slice(id.indexOf(":") + 1))?.revision ?? "";
    const forPage = Object.fromEntries(await Promise.all(names.map(async (id) => [id, left.get(id) ?? (await onBoard(page, id))] as const)));
    const a = page.answer(pressForm.parse({ ...c, saw: { ...forPage, ...c.saw } }));
    if (a.is === "kept") for (const [id, r] of Object.entries(a.revisions)) left.set(id, r);
    got.push([c.tap, short(a), short(real(pressForm.parse({ ...c, saw: { ...Object.fromEntries(names.map((id) => [id, inStore(id)])), ...c.saw } })))]);
  }
  for (const [tap, here, there] of got) expect([tap, here]).toEqual([tap, there]);
  expect(got.filter(([tap]) => ["case-forgot", "case-saw-nothing", "case-waive"].includes(tap)).map((g) => g[1])).toEqual(["question judged_since", "question changed_since", "kept"]);
  expect(new Set(got.map((g) => g[1])).size).toBeGreaterThan(5);
});
