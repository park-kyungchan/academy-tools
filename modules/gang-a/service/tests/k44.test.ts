/**
 * K44 service tests over the real service test house (`service/tests/house.ts`) and read-only SQLite store:
 * - hidden homework checked -> next proposal keeps those units and none is pale;
 * - real press for each of proposed, unasked, silent, nothing, stale, replayed from seen rows alone;
 * - bounds with a book of sixty sections through a real press;
 * - by_hand setting default on, on, off;
 * - snapshot that throws logs and leaves the press kept;
 * - read order in Proposals.#all (changed pupil before never-read or unchanged);
 * - loop-reading: by_hand hidden sections/homework are no fault (no target), table adds up to all decisions,
 *   set_homework edge cases by decision key, all_done_a as neutral frequency.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { bytesIn } from "../../contract/bounds.ts";
import { HOMEWORK, NEXT_LESSON, PUPILS, SITTINGS, TEACHER, TODAY } from "../../contract/invented/class.ts";
import { timeAt } from "../../contract/invented/day.ts";
import { seed } from "../../contract/invented/play.ts";
import nextTimeKind, { type NextTimeContent } from "../../contract/job/kinds/next-time.ts";
import { answerKey, decisionKey, homeworkKey, sectionStateKey, storeRef as ref, studentBookKey } from "../../contract/keys.ts";
import type { Board } from "../../contract/messages/api.ts";
import { press as pressSchema } from "../../contract/messages/press.ts";
import {
  doneAllSolved,
  hideProposal,
  hidingSeed,
  homeworkSteps,
  RULE_MAX_BYTES,
  snapshotOfRows,
  type HomeworkInput,
  type SeenRow,
} from "../../contract/rules.ts";
import { V7_PATH } from "../../contract/schema/build.ts";
import { engineIsHere, ScratchEngine } from "../../contract/schema/try/engine.ts";
import { Proposals } from "../proposals.ts";
import { readSettings } from "../settings.ts";
import { formatPlain, readLoop } from "../try/loop-reading.ts";
import { House, memory, ORIGIN, until } from "./house.ts";

const houses: House[] = [];
afterEach(async () => { for (const h of houses.splice(0)) await h.close(); });

const JUDGED = {
  proposal_by: "nobody",
  seen: [],
  options: ["ok", "other"],
  blind: false,
  on_paper_first: false,
  expected: "holds",
  check_on: NEXT_LESSON,
} as const;

let tapSeq = 0;
const nextTap = (tag: string): string => `k44-tap-${tag}-${++tapSeq}`;
const send = (h: House, p: Record<string, unknown>, sees: readonly string[] = []) =>
  h.press(pressSchema.parse({ tap: nextTap("p"), at: timeAt(1), device: "pc", saw: Object.fromEntries(sees.map((id) => [id, h.revision(id)])), ...p }));
const ofRule = (b: Board, rule: string, object?: string) =>
  b.proposals.filter((p) => (p.rule === rule || p.rule.startsWith(`${rule}@`)) && (object === undefined || p.object === object));
async function settled(h: House, is: (b: Board) => boolean, part: 1 | 2 = 1): Promise<Board> {
  let b = await h.board(part);
  await until("proposals settled", async () => is((b = await h.board(part))));
  return b;
}

async function openHouse(settings: Partial<House["settings"]> = {}): Promise<House> {
  const h = new House((x) => memory(x.clock));
  Object.assign(h.settings, settings);
  houses.push(h);
  await h.open();
  return h;
}

async function addPupilWithBook(
  h: House,
  pupil: string,
  edition: string,
  sectionCount: number,
  opts: { withEnrollmentDays?: string[]; longKeys?: boolean; noBook?: boolean } = {},
): Promise<{ firstSection: string; firstSmall: string; secondSmall: string }> {
  const act = (action_type: string, parameters: Record<string, unknown>) => ({ action_type, parameters });
  const prefix = opts.longKeys ? `ED_${"Q".repeat(30)}` : edition;
  const actions: { action_type: string; parameters: Record<string, unknown> }[] = [
    act("register_student", { student: ref("student", pupil), slug: pupil, name: `Pupil ${pupil}`, status: "active" }),
    act("enroll_student", {
      this: ref("enrollment", `${pupil}|${TEACHER}|2026-09-01`),
      student: ref("student", pupil),
      teacher: ref("teacher", TEACHER),
      class_label: "Part 1",
      part: 1,
      weekdays: opts.withEnrollmentDays ?? ["mon", "fri"],
      from_on: "2026-09-01",
    }),
  ];
  let firstSection = "", firstSmall = "", secondSmall = "";
  if (!opts.noBook) {
    actions.push(
      act("record_book", { this: ref("book", `b-${edition}`), title: `Book ${edition}`, grade: "M1" }),
      act("record_edition", { this: ref("book_edition", edition), book: ref("book", `b-${edition}`), label: `Edition ${edition}` }),
    );
    const seenCh = new Set<string>();
    const seenSm = new Set<string>();
    for (let i = 0; i < sectionCount; i++) {
      const chIdx = opts.longKeys ? i : Math.floor(i / 4);
      const smIdx = opts.longKeys ? i : Math.floor(i / 2);
      const chKey = `${prefix}|CH_${chIdx}`;
      const smKey = `${prefix}|SM_${smIdx}`;
      const secKey = `${prefix}|SC_${i}`;
      if (!seenCh.has(chKey)) {
        seenCh.add(chKey);
        actions.push(act("record_unit", { this: ref("book_unit", chKey), edition: ref("book_edition", edition), level: "large", title: `Ch ${chIdx}`, position: i + 1 }));
      }
      if (!seenSm.has(smKey)) {
        seenSm.add(smKey);
        if (!firstSmall) firstSmall = smKey;
        else if (!secondSmall) secondSmall = smKey;
        actions.push(act("record_unit", { this: ref("book_unit", smKey), edition: ref("book_edition", edition), parent: ref("book_unit", chKey), level: "small", title: `Sm ${smIdx}`, position: i + 1 }));
      }
      if (!firstSection) firstSection = secKey;
      actions.push(act("record_unit", { this: ref("book_unit", secKey), edition: ref("book_edition", edition), parent: ref("book_unit", smKey), level: "section", title: `Sec ${i}`, position: i + 1 }));
    }
    actions.push(act("give_book", {
      this: ref("student_book", studentBookKey(pupil, edition)),
      student: ref("student", pupil),
      edition: ref("book_edition", edition),
      role: "main",
      from_on: "2026-09-01",
    }));
  }
  // Batch in chunks to stay under engine request size if many sections.
  for (let i = 0; i < actions.length; i += 30) {
    const chunk = actions.slice(i, i + 30);
    const res = h.behind.play.batch({ request_id: `k44-seed-${pupil}-${i}`, actions: chunk.map((a, j) => ({ ...a, request_id: String(j + 1) })) }, timeAt(0));
    if (!res.ok) throw new Error(`seed failed: ${res.code} ${res.failed.join(",")}`);
  }
  return { firstSection, firstSmall, secondSmall };
}

describe("K44.3 by_hand setting", () => {
  test("by_hand defaults to true, accepts false, rejects non-boolean", async () => {
    const h = await openHouse();
    expect(h.settings.by_hand).toBe(true);
    const file = join(h.dir, "byhand.json");
    const base = { socket: "/run/x/s", store: "/var/x", state: "/var/y", origin: ORIGIN, logins: { "teacher@tailnet.invalid": TEACHER }, journal: "/var/z/journal" };
    writeFileSync(file, JSON.stringify(base));
    expect(readSettings(file).by_hand).toBe(true);
    writeFileSync(file, JSON.stringify({ ...base, by_hand: false }));
    expect(readSettings(file).by_hand).toBe(false);
    writeFileSync(file, JSON.stringify({ ...base, by_hand: "yes" }));
    expect(() => readSettings(file)).toThrow("by_hand");
  });

  test("by_hand on hides homework_amount always and omits done_all_solved from list; off restores both; all_done_a and clinic_from_wrong unchanged", async () => {
    const hOn = await openHouse({ by_hand: true });
    const state = sectionStateKey(PUPILS.mira.key, "ZZ01|12|1");
    for (const item of [answerKey(SITTINGS.mira_mid, 5), answerKey(SITTINGS.mira_new, 1)]) {
      expect(await send(hOn, { do: "judge_item", attempt_item: item, verdict: "done", solved_again: true, decided: JUDGED }, [`attempt_item:${item}`])).toMatchObject({ is: "kept" });
    }
    const bOn = await settled(hOn, (b) => ofRule(b, "clinic_from_wrong", `student:${PUPILS.mira.key}`).length > 0 && ofRule(b, "homework_amount", `student:${PUPILS.mira.key}`).length > 0);
    await Bun.sleep(100);
    const bOn2 = await hOn.board();
    expect(ofRule(bOn2, "done_all_solved")).toEqual([]);
    expect(ofRule(bOn2, "homework_amount").every((p) => p.hidden === true)).toBe(true);
    expect(ofRule(bOn2, "all_done_a").every((p) => p.hidden === true)).toBe(true);
    expect(ofRule(bOn2, "clinic_from_wrong").every((p) => p.hidden === false)).toBe(true);

    // Off restores done_all_solved and 1-in-4 seed hiding for homework_amount.
    const hOff = await openHouse({ by_hand: false });
    for (const item of [answerKey(SITTINGS.mira_mid, 5), answerKey(SITTINGS.mira_new, 1)]) {
      expect(await send(hOff, { do: "judge_item", attempt_item: item, verdict: "done", solved_again: true, decided: JUDGED }, [`attempt_item:${item}`])).toMatchObject({ is: "kept" });
    }
    const bOff = await settled(hOff, (b) => ofRule(b, "done_all_solved", `section_state:${state}`).length > 0 && ofRule(b, "homework_amount", `student:${PUPILS.mira.key}`).length > 0);
    expect(ofRule(bOff, "done_all_solved", `section_state:${state}`)[0]!.hidden).toBe(false);
    const hwOff = ofRule(bOff, "homework_amount", `student:${PUPILS.mira.key}`)[0]!;
    expect(hwOff.hidden).toBe(hideProposal(hidingSeed(hwOff.rule, { pupil: PUPILS.mira.key, day: TODAY }), false));
    void bOn;
  });
});

describe("K44.1 hidden homework checked -> next proposal keeps units and none is pale", () => {
  test("through house: blind homework naming rule leaves no unit pale after check", async () => {
    const h = await openHouse({ by_hand: true });
    const pupil = "p-k44-hid", edition = "K44H";
    const { firstSmall, secondSmall } = await addPupilWithBook(h, pupil, edition, 6);
    const him = `student:${pupil}`;
    const b = await settled(h, (x) => ofRule(x, "homework_amount", him).length > 0);
    const prop = ofRule(b, "homework_amount", him)[0]!;
    expect(prop.hidden).toBe(true);
    expect(prop.value["units"]).toEqual([firstSmall, secondSmall]);

    // Give only firstSmall with blind: true.
    const tap = nextTap("hid-hw");
    expect(await send(h, {
      tap,
      do: "set_homework",
      student: pupil,
      given_on: TODAY,
      due_on: "2027-01-15",
      text: `- 2027-01-15까지\n- Unit 1`,
      units: [firstSmall],
      parts: [{ line: 0, on: "book_unit", key: firstSmall, how: "solve" }],
      free_days: 3,
      decided: { ...JUDGED, proposal_by: "code", proposal: prop.reason, proposal_version: prop.rule, rule: prop.rule, proposed: prop.value, blind: true },
    })).toMatchObject({ is: "kept" });
    const hwKey = homeworkKey(tap);
    expect(await send(h, { do: "check_homework", homework: hwKey, all_done: true, not_done: [], done_percent: 100, grade: "4", blind: false }, [`homework:${hwKey}`])).toMatchObject({ is: "kept" });

    // Next proposal keeps secondSmall (not left out) and has zero pale units.
    const d = nextTimeKind.derive(
      { student: pupil, day: TODAY },
      nextTimeKind.facts.parse({
        board: h.behind.play.fn("sql_board", { students: [pupil], today: TODAY, recent: "2026-12-12" }),
        today_told: [],
        today_hw: null,
        book: h.behind.play.fn("sql_book", { edition }),
        sections: h.behind.play.fn("sql_section_states", { student: pupil, edition }),
        past: h.behind.play.fn("sql_homework_past", { student: pupil }),
        days: h.behind.play.fn("sql_days_ahead", { student: pupil, today: TODAY }),
        calendar: [],
      }),
      { due_on: "2027-01-15" },
    );
    const c = d.content as NextTimeContent;
    expect(c.pale).toEqual([]);
    expect(c.units).toContain(secondSmall);
  });
});

describe("K44.2 snapshots through real presses (proposed, unasked, silent, nothing, stale, bounds, fault)", () => {
  test("proposed round-trips through real house presses and replays identically", async () => {
    const hProp = await openHouse({ by_hand: false });
    const miraState = sectionStateKey(PUPILS.mira.key, "ZZ01|12|1");
    for (const item of [answerKey(SITTINGS.mira_mid, 5), answerKey(SITTINGS.mira_new, 1)]) {
      expect(await send(hProp, { do: "judge_item", attempt_item: item, verdict: "done", solved_again: true, decided: JUDGED }, [`attempt_item:${item}`])).toMatchObject({ is: "kept" });
    }
    const bProp = await settled(hProp, (x) => ofRule(x, "homework_amount", `student:${PUPILS.mira.key}`).length > 0 && ofRule(x, "done_all_solved", `section_state:${miraState}`).length > 0);
    const hwProp = ofRule(bProp, "homework_amount", `student:${PUPILS.mira.key}`)[0]!;
    const secProp = ofRule(bProp, "done_all_solved", `section_state:${miraState}`)[0]!;

    const tapHwProp = nextTap("hw-prop");
    expect(await send(hProp, {
      tap: tapHwProp, do: "set_homework", student: PUPILS.mira.key, given_on: TODAY, due_on: NEXT_LESSON, text: "HW", units: ["ZZ01|12"], free_days: 5,
      decided: { ...JUDGED, proposal_by: "code", proposal: hwProp.reason, proposal_version: hwProp.rule, rule: hwProp.rule, proposed: hwProp.value },
    })).toMatchObject({ is: "kept" });
    const snapHwProp = snapshotOfRows(hProp.behind.play.get("lesson_decision", decisionKey(tapHwProp))!.props["seen"] as SeenRow[])!;
    expect(snapHwProp).toMatchObject({ rule: "homework_amount@2", how: "proposed", stale: false, cut: false });
    expect(homeworkSteps(snapHwProp.basis as HomeworkInput)?.units).toEqual(hwProp.value["units"] as string[]);

    const tapSecProp = nextTap("sec-prop");
    expect(await send(hProp, {
      tap: tapSecProp, do: "judge_section", section_state: miraState, verdict: "done", on: TODAY, with_items: [],
      decided: { ...JUDGED, proposal_by: "code", proposal: secProp.reason, proposal_version: secProp.rule, rule: secProp.rule, proposed: secProp.value },
    }, [`section_state:${miraState}`])).toMatchObject({ is: "kept" });
    const snapSecProp = snapshotOfRows(hProp.behind.play.get("lesson_decision", decisionKey(tapSecProp))!.props["seen"] as SeenRow[])!;
    expect(snapSecProp).toMatchObject({ rule: "done_all_solved@1", how: "proposed", value: { verdict: "done" }, stale: false, cut: false });
    expect(doneAllSolved(snapSecProp.basis as Parameters<typeof doneAllSolved>[0])).toBe(true);
  });

  test("unasked round-trips through real house presses and replays identically", async () => {
    const hUn = await openHouse({ by_hand: true });
    const miraState = sectionStateKey(PUPILS.mira.key, "ZZ01|12|1");
    for (const item of [answerKey(SITTINGS.mira_mid, 5), answerKey(SITTINGS.mira_new, 1)]) {
      expect(await send(hUn, { do: "judge_item", attempt_item: item, verdict: "done", solved_again: true, decided: JUDGED }, [`attempt_item:${item}`])).toMatchObject({ is: "kept" });
    }
    await settled(hUn, (x) => ofRule(x, "homework_amount", `student:${PUPILS.mira.key}`).length > 0 && ofRule(x, "clinic_from_wrong", `student:${PUPILS.mira.key}`).length > 0);
    await settled(hUn, (x) => x.rows.filter((r) => r.part === "item" && r.student === PUPILS.mira.key && r.about === "ZZ01|12|1" && r.state === "open").length === 0);
    await Bun.sleep(100);
    const tapHwUn = nextTap("hw-un");
    expect(await send(hUn, { tap: tapHwUn, do: "set_homework", student: PUPILS.mira.key, given_on: TODAY, due_on: NEXT_LESSON, text: "HW", units: ["ZZ01|12"], free_days: 5, decided: JUDGED })).toMatchObject({ is: "kept" });
    const snapHwUn = snapshotOfRows(hUn.behind.play.get("lesson_decision", decisionKey(tapHwUn))!.props["seen"] as SeenRow[])!;
    expect(snapHwUn).toMatchObject({ rule: "homework_amount@2", how: "unasked", stale: false, cut: false });
    expect(homeworkSteps(snapHwUn.basis as HomeworkInput)?.units).toEqual((snapHwUn.value as { units: string[] }).units);

    const tapSecUn = nextTap("sec-un");
    expect(await send(hUn, { tap: tapSecUn, do: "judge_section", section_state: miraState, verdict: "done", on: TODAY, with_items: [], decided: JUDGED }, [`section_state:${miraState}`])).toMatchObject({ is: "kept" });
    const snapSecUn = snapshotOfRows(hUn.behind.play.get("lesson_decision", decisionKey(tapSecUn))!.props["seen"] as SeenRow[])!;
    expect(snapSecUn).toMatchObject({ rule: "done_all_solved@1", how: "unasked", value: { verdict: "done" }, stale: false, cut: false });
    expect(doneAllSolved(snapSecUn.basis as Parameters<typeof doneAllSolved>[0])).toBe(true);
  });

  test("silent round-trips through real house presses and replays identically", async () => {
    const hSil = await openHouse({ by_hand: false });
    const miraState = sectionStateKey(PUPILS.mira.key, "ZZ01|12|1");
    const vegaState = sectionStateKey(PUPILS.vega.key, "ZZ01|12|2");
    const stopSeedTap = nextTap("stop-seed");
    expect(hSil.behind.play.batch({
      request_id: "open-vega-stop",
      actions: [
        { request_id: "1", action_type: "open_section", parameters: { this: ref("section_state", vegaState), student: ref("student", PUPILS.vega.key), section: ref("book_unit", "ZZ01|12|2"), since_on: TODAY } },
      ],
    }, timeAt(0)).ok).toBe(true);
    await hSil.again();
    expect(await send(hSil, {
      tap: stopSeedTap, do: "judge_section", section_state: vegaState, verdict: "done", on: TODAY, with_items: [],
      decided: { ...JUDGED, proposal_by: "code", proposal: "done_all_solved", proposal_version: "done_all_solved@1", rule: "done_all_solved@1", proposed: { verdict: "done" }, blind: false },
    }, [`section_state:${vegaState}`])).toMatchObject({ is: "kept" });
    expect(await send(hSil, { do: "record_outcome", decision: decisionKey(stopSeedTap), verdict: "not_held", evidence: [], excused: false })).toMatchObject({ is: "kept" });
    await settled(hSil, (x) => x.rules_stopped.some((r) => r.rule === "done_all_solved"));
    for (const item of [answerKey(SITTINGS.mira_mid, 5), answerKey(SITTINGS.mira_new, 1)]) {
      expect(await send(hSil, { do: "judge_item", attempt_item: item, verdict: "done", solved_again: true, decided: JUDGED }, [`attempt_item:${item}`])).toMatchObject({ is: "kept" });
    }
    await settled(hSil, (x) => ofRule(x, "clinic_from_wrong", `student:${PUPILS.mira.key}`).length > 0 && x.rows.filter((r) => r.part === "item" && r.student === PUPILS.mira.key && r.about === "ZZ01|12|1" && r.state === "open").length === 0);
    await Bun.sleep(100);

    const tapSecSil = nextTap("sec-sil");
    expect(await send(hSil, { tap: tapSecSil, do: "judge_section", section_state: miraState, verdict: "done", on: TODAY, with_items: [], decided: JUDGED }, [`section_state:${miraState}`])).toMatchObject({ is: "kept" });
    const snapSecSil = snapshotOfRows(hSil.behind.play.get("lesson_decision", decisionKey(tapSecSil))!.props["seen"] as SeenRow[])!;
    expect(snapSecSil).toMatchObject({ rule: "done_all_solved@1", how: "silent", value: { verdict: "done" }, stale: false, cut: false });
    expect(doneAllSolved(snapSecSil.basis as Parameters<typeof doneAllSolved>[0])).toBe(true);
  });

  test("nothing (rule_says_nothing, no_test) round-trips through real house presses and replays identically", async () => {
    const hNoth = await openHouse({ by_hand: true });
    const miraState = sectionStateKey(PUPILS.mira.key, "ZZ01|12|1");
    await addPupilWithBook(hNoth, "p-k44-notest", "K44N", 2);
    const noTestSec = sectionStateKey("p-k44-notest", "K44N|SC_0");
    expect(hNoth.behind.play.batch({
      request_id: "open-notest",
      actions: [{ request_id: "1", action_type: "open_section", parameters: { this: ref("section_state", noTestSec), student: ref("student", "p-k44-notest"), section: ref("book_unit", "K44N|SC_0"), since_on: TODAY } }],
    }, timeAt(0)).ok).toBe(true);
    await hNoth.again();
    await settled(hNoth, (x) => ofRule(x, "homework_amount", `student:p-k44-notest`).length > 0 && ofRule(x, "clinic_from_wrong", `student:${PUPILS.mira.key}`).length > 0);
    await Bun.sleep(100);

    const tapRuleSaysNothing = nextTap("sec-noth");
    expect(await send(hNoth, { tap: tapRuleSaysNothing, do: "judge_section", section_state: miraState, verdict: "open", on: TODAY, with_items: [], decided: JUDGED }, [`section_state:${miraState}`])).toMatchObject({ is: "kept" });
    const snapNoth = snapshotOfRows(hNoth.behind.play.get("lesson_decision", decisionKey(tapRuleSaysNothing))!.props["seen"] as SeenRow[])!;
    expect(snapNoth).toMatchObject({ rule: "done_all_solved@1", how: "nothing", value: "rule_says_nothing", stale: false, cut: false });
    expect(doneAllSolved(snapNoth.basis as Parameters<typeof doneAllSolved>[0])).toBe(false);

    const tapNoTest = nextTap("sec-notest");
    expect(await send(hNoth, { tap: tapNoTest, do: "judge_section", section_state: noTestSec, verdict: "done", on: TODAY, with_items: [], decided: JUDGED }, [`section_state:${noTestSec}`])).toMatchObject({ is: "kept" });
    const snapNoTest = snapshotOfRows(hNoth.behind.play.get("lesson_decision", decisionKey(tapNoTest))!.props["seen"] as SeenRow[])!;
    expect(snapNoTest).toMatchObject({ rule: "done_all_solved@1", how: "nothing", value: "no_test", stale: false, cut: false });
    expect(doneAllSolved(snapNoTest.basis as Parameters<typeof doneAllSolved>[0])).toBe(false);
  });

  test("stale snapshot is marked stale when pupil rows change before re-reading completes", async () => {
    const hStale = await openHouse({ by_hand: true });
    await settled(hStale, (x) => ofRule(x, "homework_amount", `student:${PUPILS.mira.key}`).length > 0);
    const origFn = hStale.behind.store.fn.bind(hStale.behind.store);
    let releaseRead!: () => void;
    const gate = new Promise<void>((r) => { releaseRead = r; });
    hStale.behind.store.fn = async (name, p, press) => {
      if (name === "sql_clinic_sources" && (p as { student?: string }).student === PUPILS.mira.key) await gate;
      return origFn(name, p, press);
    };
    try {
      const item = answerKey(SITTINGS.mira_mid, 5);
      expect(await send(hStale, { do: "judge_item", attempt_item: item, verdict: "done", solved_again: true, decided: JUDGED }, [`attempt_item:${item}`])).toMatchObject({ is: "kept" });
      await settled(hStale, (x) => !x.rows.some((r) => r.part === "item" && r.key === item));
      const tapStale = nextTap("hw-stale");
      expect(await send(hStale, { tap: tapStale, do: "set_homework", student: PUPILS.mira.key, given_on: TODAY, due_on: NEXT_LESSON, text: "HW", units: ["ZZ01|12"], free_days: 5, decided: JUDGED })).toMatchObject({ is: "kept" });
      const snapStale = snapshotOfRows(hStale.behind.play.get("lesson_decision", decisionKey(tapStale))!.props["seen"] as SeenRow[])!;
      expect(snapStale).toMatchObject({ rule: "homework_amount@2", how: "unasked", stale: true });
    } finally {
      releaseRead();
    }
  });

  test("bounds with a book of sixty sections through a real press", async () => {
    const h = await openHouse({ by_hand: true });
    await addPupilWithBook(h, "p-k44-60", "K44L", 60, { longKeys: true });
    await h.again();
    await settled(h, (x) => ofRule(x, "homework_amount", "student:p-k44-60").length > 0);
    const tap = nextTap("hw-60");
    expect(await send(h, { tap, do: "set_homework", student: "p-k44-60", given_on: TODAY, due_on: NEXT_LESSON, text: "HW 60", units: [`ED_${"Q".repeat(30)}|SC_0`], free_days: 5, decided: JUDGED })).toMatchObject({ is: "kept" });
    const seen = h.behind.play.get("lesson_decision", decisionKey(tap))!.props["seen"] as SeenRow[];
    const payloadBytes = seen.filter((r) => r.what !== "rule.read").reduce((s, r) => s + bytesIn(r.value), 0);
    expect(payloadBytes).toBeLessThanOrEqual(RULE_MAX_BYTES);
    expect(seen.filter((r) => r.what === "rule.read")).toHaveLength(1);
    expect(seen.some((r) => r.what === "rule.cut")).toBe(true);
    expect(snapshotOfRows(seen)).toMatchObject({ rule: "homework_amount@2", how: "unasked", cut: true });
  });

  test("a snapshot that throws is logged and never costs the press", async () => {
    const h = await openHouse({ by_hand: true });
    const origError = console.error;
    const errors: string[] = [];
    console.error = (...args: unknown[]) => { errors.push(args.join(" ")); };
    try {
      // Throw inside rules lookup / snapshot path by making proposals.snapshot throw via monkey-patched board row getter.
      const origSnapshot = Proposals.prototype.snapshot;
      Proposals.prototype.snapshot = () => { throw new Error("boom_snapshot"); };
      try {
        const tap = nextTap("hw-boom");
        expect(await send(h, { tap, do: "set_homework", student: PUPILS.vega.key, given_on: TODAY, due_on: NEXT_LESSON, text: "HW", units: ["ZZ01|12"], free_days: 5, decided: JUDGED })).toMatchObject({ is: "kept" });
        expect(h.behind.play.get("lesson_decision", decisionKey(tap))).not.toBeNull();
        expect(errors.some((e) => e.includes("boom_snapshot"))).toBe(true);
      } finally {
        Proposals.prototype.snapshot = origSnapshot;
      }
    } finally {
      console.error = origError;
    }
  });
});

describe("K44.4 read order in Proposals.#all", () => {
  test("pupil whose rows changed since an existing reading is read before never-read and unchanged pupils", async () => {
    const readOrder: string[] = [];
    let currentRows = [
      { part: "pupil" as const, student: "p-a", key: "p-a", revision: "1", about: "", label: "A", state: "active", kind: "", day: TODAY, n: 0, text: "", early: 0, copied: 0, was: "" },
      { part: "pupil" as const, student: "p-b", key: "p-b", revision: "1", about: "", label: "B", state: "active", kind: "", day: TODAY, n: 0, text: "", early: 0, copied: 0, was: "" },
      { part: "pupil" as const, student: "p-c", key: "p-c", revision: "1", about: "", label: "C", state: "active", kind: "", day: TODAY, n: 0, text: "", early: 0, copied: 0, was: "" },
    ];
    const proposals = new Proposals({
      store: {
        fn: async (name: string, args: Record<string, unknown>) => {
          if (name === "sql_clinic_sources") {
            readOrder.push(String(args["student"]));
            return [];
          }
          if (name === "sql_days_ahead") return [];
          return [];
        },
      } as unknown as ConstructorParameters<typeof Proposals>[0]["store"],
      rules: () => [],
      today: () => TODAY,
      rows: () => currentRows,
      days: () => [],
      changed: () => {},
    });

    await proposals.look();
    expect(readOrder).toEqual(["p-a", "p-b", "p-c"]);

    // Now p-c changes, p-new is never read, p-a & p-b are unchanged.
    readOrder.length = 0;
    currentRows = [
      currentRows[0]!,
      currentRows[1]!,
      { ...currentRows[2]!, revision: "2" },
      { part: "pupil" as const, student: "p-new", key: "p-new", revision: "1", about: "", label: "N", state: "active", kind: "", day: TODAY, n: 0, text: "", early: 0, copied: 0, was: "" },
    ];
    await proposals.look();
    expect(readOrder).toEqual(["p-c", "p-new"]);
  });
});

describe.skipIf(!engineIsHere())("K44.5 weekly loop-reading with by_hand, decision table, homework edge cases, and all_done_a frequency", () => {
  test("by_hand treats hidden sections/homework as no fault without target; table adds up to all decisions; edge cases list keys; all_done_a uses neutral frequency words", () => {
    const e = new ScratchEngine(V7_PATH);
    seed(e);
    const act = (request_id: string, action_type: string, parameters: Record<string, unknown>) => ({ request_id, action_type, parameters });
    const base = (key: string, at: string, more: Record<string, unknown> = {}) => ({
      this: ref("lesson_decision", key),
      teacher: ref("teacher", TEACHER),
      device: "pc",
      tapped_at: at,
      proposal_by: "nobody",
      seen: [],
      options: ["ok"],
      choice: "done",
      blind: false,
      on_paper_first: false,
      expected: "holds",
      check_on: "2027-02-22",
      ...more,
    });
    const res = e.batch({
      request_id: "k44-reading",
      actions: [
        act("r1", "register_rule", { this: ref("proposing_rule", "all_done_a"), by: "code", version: "1" }),
        act("r2", "register_rule", { this: ref("proposing_rule", "homework_amount"), by: "code", version: "2" }),
        act("r3", "register_rule", { this: ref("proposing_rule", "done_all_solved"), by: "code", version: "1" }),
        act("r4", "register_rule", { this: ref("proposing_rule", "clinic_from_wrong"), by: "code", version: "1" }),
        // 1. judge_section hidden with done_all_solved (no fault under by_hand, fault without)
        act("d1", "judge_section", {
          ...base("d-k44-sec-hidden", "2027-01-12T02:00:00Z", {
            proposal_by: "code", proposal: "done", proposal_version: "done_all_solved@1",
            rule: ref("proposing_rule", "done_all_solved"), blind: true, agrees: true, reason: "checked",
            seen: [
              { what: "rule.read", key: "done_all_solved@1", revision: "1/1", value: "2027-01-12T04:01:00Z|stale", read_at: "2027-01-12T02:00:00Z" },
              { what: "rule.proposed", key: "done_all_solved@1", revision: "1/1", value: JSON.stringify({ verdict: "done" }), read_at: "2027-01-12T02:00:00Z" },
              { what: "rule.basis", key: "done_all_solved@1", revision: "1/1", value: JSON.stringify({ tests: 1, answers: [], clinics_waiting: 0 }), read_at: "2027-01-12T02:00:00Z" },
            ],
          }),
          section_state: ref("section_state", sectionStateKey(PUPILS.deneb.key, "ZZ01|12|2")),
          verdict: "done",
          since_on: "2027-01-12",
        }),
        // 2. set_homework hidden, unasked, differs from guessed units
        act("d2", "set_homework", {
          ...base("d-k44-hw-diff", "2027-01-12T02:10:00Z", {
            blind: true,
            choice: "1 unit",
            seen: [
              { what: "rule.read", key: "homework_amount@2", revision: "1/1", value: "2027-01-12T02:09:00Z|fresh", read_at: "2027-01-12T02:10:00Z" },
              { what: "rule.unasked", key: "homework_amount@2", revision: "1/1", value: JSON.stringify({ units: ["ZZ01|12", "ZZ01|21"] }), read_at: "2027-01-12T02:10:00Z" },
              { what: "rule.cut", key: "homework_amount@2", revision: "1/1", value: "4000", read_at: "2027-01-12T02:10:00Z" },
            ],
          }),
          homework: ref("homework", "h-k44-hw-diff"),
          student: ref("student", PUPILS.vega.key),
          given_on: "2027-01-12",
          due_on: "2027-01-18",
          text: "Unit 12 only",
          units: [ref("book_unit", "ZZ01|12")],
          free_days: 6,
        }),
        // 3. set_homework hidden, unasked, equals guessed units
        act("d3", "set_homework", {
          ...base("d-k44-hw-same", "2027-01-12T02:20:00Z", {
            blind: true,
            choice: "1 unit",
            seen: [
              { what: "rule.read", key: "homework_amount@2", revision: "1/1", value: "2027-01-12T02:19:00Z|fresh", read_at: "2027-01-12T02:20:00Z" },
              { what: "rule.unasked", key: "homework_amount@2", revision: "1/1", value: JSON.stringify({ units: ["ZZ01|12"] }), read_at: "2027-01-12T02:20:00Z" },
              { what: "rule.basis", key: "homework_amount@2", revision: "1/1", value: JSON.stringify({ at: "ZZ01|12|1", days: 4, left_out: [], past: [], runs: [] }), read_at: "2027-01-12T02:20:00Z" },
            ],
          }),
          homework: ref("homework", "h-k44-hw-same"),
          student: ref("student", PUPILS.mira.key),
          given_on: "2027-01-12",
          due_on: "2027-01-18",
          text: "Unit 12",
          units: [ref("book_unit", "ZZ01|12")],
          free_days: 6,
        }),
        // 4. all_done_a check (grade 3)
        act("c1", "check_homework", {
          this: ref("homework", HOMEWORK.altair),
          check: ref("homework_check", "q-k44-1"),
          state: "checked",
          done_percent: 80,
          not_done: ["x"],
          grade: "3",
          rule: ref("proposing_rule", "all_done_a"),
          proposed: JSON.stringify({ all_done: true, grade: "4" }),
          proposal_version: "all_done_a@1",
          blind: true,
          agrees: false,
          teacher: ref("teacher", TEACHER),
          device: "pc",
          tapped_at: "2027-01-12T03:00:00Z",
        }),
      ],
    }, "2027-01-12T04:00:00Z");
    if (!res.ok) throw new Error(`batch failed: ${res.code} ${res.failed.join(",")}`);

    const store = join(e.dir, "academy_memory.sqlite");
    const r = readLoop({ store, from: "2027-01-12", until: "2027-01-12", teacher: TEACHER, seed: 1, by_hand: true });
    expect(r.hidden_share.faults).toEqual([]);
    expect(r.hidden_share.homework_amount.target).toBeNull();
    expect(r.hidden_share.done_all_solved).toEqual({ total: 1, hidden: 1, share: 1, target: null });

    // Table adds up to all decisions.
    const sumTotal = r.by_kind.reduce((s, row) => s + row.total, 0);
    expect(sumTotal).toBe(r.by_way_in.total);
    for (const row of r.by_kind) {
      expect(row.by_how.proposed + row.by_how.silent + row.by_how.unasked + row.by_how.nothing + row.by_how.none).toBe(row.total);
    }
    const secRow = r.by_kind.find((x) => x.kind === "judge_section")!;
    expect(secRow).toMatchObject({ total: 1, with_basis: 1, stale: 1, read_later: 1, with_reason: 1, hidden: 1, hidden_equal: 1 });
    const hwRow = r.by_kind.find((x) => x.kind === "set_homework")!;
    expect(hwRow).toMatchObject({ total: 2, with_basis: 1, cut: 1, stale: 0, read_later: 0, hidden: 2, hidden_equal: 1 });

    // Edge cases of set_homework by decision key.
    expect(r.homework_edge_cases).toEqual({ total: 2, agreed: 1, differed: 1, differed_keys: ["d-k44-hw-diff"] });

    // Constant guess reported as a frequency without calling it right or wrong.
    expect(r.constant_guess).toMatchObject({ rule: "all_done_a", total: 1, grade_a_count: 0, frequency: 0 });
    const plain = formatPlain(r);
    expect(plain).toContain("all_done_a:");
    expect(r.constant_guess.summary).not.toMatch(/\b(right|wrong|correct|incorrect|agreed|differed|accurate|error|mistake)\b/i);
  });
});
