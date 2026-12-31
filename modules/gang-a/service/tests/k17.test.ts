/**
 * K17: the service, ten doubts — one test for each claim, proved against the real service code.
 */
import { afterEach, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { EXAM, ITEM_TYPES, PUPILS, SITTINGS, TEACHER, TODAY } from "../../contract/invented/class.ts";
import { timeAt } from "../../contract/invented/day.ts";
import type { Call } from "../../contract/job/kind.ts";
import { answerKey, ownKey, recordKey, sectionStateKey, storeRef, studentBookKey } from "../../contract/keys.ts";
import { jobAnswer, type PressAnswer } from "../../contract/messages/api.ts";
import { press as pressSchema } from "../../contract/messages/press.ts";
import type { Outcome } from "../../contract/ops/table.ts";
import type { OpAnswers } from "../jobs.ts";
import { House, memory, MemoryOnt, note, Page, until } from "./house.ts";

const houses: House[] = [];
afterEach(async () => {
  for (const h of houses.splice(0)) await h.close();
});

async function openHouse(parts: Parameters<House["open"]>[0] = {}): Promise<House> {
  const h = new House();
  houses.push(h);
  return await h.open(parts);
}

test("K17.4 caller's own fields do not win over the store, and keep_there never writes another pupil's text here", async () => {
  const calls: Call[] = [];
  const rowsByLms: Record<string, Record<string, string>> = {
    [PUPILS.vega.lms]: { progress: "- Vega's real LMS text", attendance: "Y" },
    [PUPILS.mira.lms]: { progress: "- Mira's private LMS text", attendance: "Y" },
  };
  const ops: OpAnswers = {
    ask: async (c): Promise<Outcome> => {
      calls.push(c);
      if (c.op === "dailyrecord.get") {
        const lms = String(c.input["student"] ?? "");
        const fields = Object.entries(rowsByLms[lms] ?? {}).map(([field, value]) => ({ field, value }));
        return { is: "ok", data: { records: [{ lessonDate: c.input["day"], recordStatus: "observed", reportState: "not_created", fields }] } };
      }
      if (c.op === "dailyrecord.draft") return { is: "ok", data: { composed: { progress: [] }, diff: [], suggestions: [], refusals: [], validators: { errors: 0 } } };
      if (c.op === "dailyrecord.check") return { is: "ok", data: { errors: 0, warnings: 0, violations: [] } };
      return { is: "ok", data: {} };
    },
    others: async () => ({}),
  };
  const h = await openHouse({ ops, draft: undefined, there: undefined });

  // Spoof Mira's LMS number and first_day on Vega's daily_record job, then try keep_there on Vega's record.
  const v = jobAnswer.parse(await (await h.ask("/api/job/daily_record", {
    body: { input: { student: PUPILS.vega.key, day: TODAY, lms: PUPILS.mira.lms, first_day: true } },
  })).json());
  expect(v.code).toBeUndefined();
  // Every LMS call must use Vega's own LMS number from the store, never Mira's.
  expect(calls.filter((c) => c.op === "dailyrecord.get").map((c) => c.input["student"])).toEqual([PUPILS.vega.lms]);

  const vegaRecord = recordKey(PUPILS.vega.key, TODAY);
  const keep = await h.press(pressSchema.parse({
    do: "keep_there", tap: "tap-k17-4-keep", at: timeAt(1), device: "pc",
    saw: { [`lesson_record:${vegaRecord}`]: h.revision(`lesson_record:${vegaRecord}`) },
    what: "lesson_record", object: vegaRecord, digest: v.base,
  }));
  expect(keep).toMatchObject({ is: "kept" });
  expect(h.behind.play.get("lesson_record", vegaRecord)?.props["progress"]).toBe("- Vega's real LMS text");

  // Spoof first_day: false on Spica's actual first day: the store's true must still stop a homework grade.
  const spicaRec = recordKey(PUPILS.spica.key, PUPILS.spica.from);
  await h.press(pressSchema.parse({
    do: "write_record", tap: "tap-k17-4-spica", at: timeAt(1), device: "pc",
    saw: { [`lesson_record:${spicaRec}`]: h.revision(`lesson_record:${spicaRec}`) },
    student: PUPILS.spica.key, day: PUPILS.spica.from,
    text: { progress: "First day", homework: "", lesson_memo: "", previous_homework: "4" },
  }));
  const spicaView = jobAnswer.parse(await (await h.ask("/api/job/daily_record", {
    body: { input: { student: PUPILS.spica.key, day: PUPILS.spica.from, first_day: false } },
  })).json());
  expect(spicaView.view.presses[0]?.off).toBe("first_day_has_no_homework_grade");

  // Spoof name, title, course, book on Deneb's book_report: store values must win.
  const report = studentBookKey(PUPILS.deneb.key, "ZZ02");
  expect(h.behind.play.batch({
    request_id: "k17-4-book-no",
    actions: [{ request_id: "1", action_type: "note_book_no", parameters: { this: storeRef("student_book", report), book_no: "900000002002" } }],
  }, timeAt(1)).ok).toBe(true);
  const brOps: Call[] = [];
  const origAsk = ops.ask;
  ops.ask = async (c) => {
    brOps.push(c);
    if (c.op === "report.book") return { is: "ok", data: { ok: true } };
    if (c.op === "pdf.report") return { is: "ok", data: { outputPath: "/tmp/invented/r.pdf", sha256: "8".repeat(64), pages: 2 } };
    return origAsk(c);
  };
  const br = jobAnswer.parse(await (await h.ask("/api/job/book_report", {
    body: { input: { student: PUPILS.deneb.key, day: TODAY, report, lms: PUPILS.mira.lms, name: "Wrong Name", title: "Wrong Title", course: "9999", book: "8888" } },
  })).json());
  expect(br.code).toBeUndefined();
  expect(brOps.find((c) => c.op === "report.book")?.input).toMatchObject({ student: PUPILS.deneb.lms, course: "900000001002", book: "900000002002" });
  expect(br.content).toMatchObject({ name: PUPILS.deneb.name, title: "Lantern 1-1" });
});

test("K17.1 a live press from a second device of the same kind does not overwrite an outbox press without a question", async () => {
  const h = await openHouse();
  const key = recordKey(PUPILS.vega.key, TODAY), id = `lesson_record:${key}`;
  // Establish r0 on the record.
  expect(await h.press(pressSchema.parse({
    do: "write_record", tap: "tap-k17-1-r0", at: timeAt(1), device: "pc",
    saw: { [id]: "" }, student: PUPILS.vega.key, day: TODAY, text: { progress: "initial" },
  }))).toMatchObject({ is: "kept" });
  const r0 = h.revision(id);

  // Device 1 (phone) sends an offline press via /api/outbox moving r0 -> r1.
  const offlinePress = pressSchema.parse({
    do: "write_record", tap: "tap-k17-1-offline", at: timeAt(2), device: "phone",
    saw: { [id]: r0 }, student: PUPILS.vega.key, day: TODAY, text: { progress: "from phone 1 offline" },
  });
  const boxRes = (await (await h.ask("/api/outbox", { body: { taps: [offlinePress] } })).json()) as { answers: PressAnswer[] };
  expect(boxRes.answers).toMatchObject([{ is: "kept" }]);
  const r1 = h.revision(id);
  expect(r1).not.toBe(r0);

  // Device 2 (another phone, same device kind) still shows r0 and presses live via /api/press.
  const livePress = pressSchema.parse({
    do: "write_record", tap: "tap-k17-1-live", at: timeAt(3), device: "phone",
    saw: { [id]: r0 }, student: PUPILS.vega.key, day: TODAY, text: { progress: "from phone 2 live" },
  });
  expect(await h.press(livePress)).toMatchObject({ is: "question", code: "changed_since" });
  expect(h.behind.play.get("lesson_record", key)?.props["progress"]).toBe("from phone 1 offline");
});

test("K17.9 clinic item_bank.fill and read.tests_fill deliver once instead of looping forever", async () => {
  const counts: Record<string, number> = {};
  let slowMs = 80;
  const ops: OpAnswers = {
    ask: async (c): Promise<Outcome> => {
      counts[c.op] = (counts[c.op] ?? 0) + 1;
      if (slowMs) await Bun.sleep(slowMs);
      if (c.op === "item_bank.fill") return { is: "ok", data: { items: [], totalCount: 0, missing: { nothing: true, types: [] }, fill: { limit: 50, fetchedItems: 2, left: { items: 0 } } } };
      if (c.op === "read.tests_fill") return { is: "ok", data: { sittings: 3, sittingsWithItems: 3, firstClassDay: "2026-11-02" } };
      if (c.op === "item_bank.find") return { is: "ok", data: { items: [], totalCount: 0, missing: { nothing: true, types: [] } } };
      return { is: "ok", data: {} };
    },
    others: async () => ({}),
  };
  const h = await openHouse({ ops, draft: undefined, there: undefined });
  const page = await h.page().come();

  // 1) Slow item_bank.fill: first ask says reading, job event fires, second ask delivers without a second fill call.
  const fillBody = { input: { student: PUPILS.mira.key, day: TODAY }, edits: { tray: "similar_items", fetch_types: [{ type: ITEM_TYPES[0].key, unit: "11" }] } };
  const firstFill = jobAnswer.parse(await (await h.ask("/api/job/clinic", { body: fillBody })).json());
  expect(firstFill.code).toBe("reading");
  await until("fill ready event", () => page.got.some((e) => e.is === "job" && e.kind === "clinic"), 2000);
  const secondFill = jobAnswer.parse(await (await h.ask("/api/job/clinic", { body: fillBody })).json());
  expect(secondFill.code).toBeUndefined();
  expect((secondFill.content as { fetched_count?: number }).fetched_count).toBe(2);
  expect(counts["item_bank.fill"]).toBe(1);

  // 2) Slow read.tests_fill: same — delivered on second ask with only one call.
  page.got.length = 0;
  const testsBody = { input: { student: PUPILS.mira.key, day: TODAY }, edits: { read_tests_fill: true } };
  const firstTests = jobAnswer.parse(await (await h.ask("/api/job/clinic", { body: testsBody })).json());
  expect(firstTests.code).toBe("reading");
  await until("tests_fill ready event", () => page.got.some((e) => e.is === "job" && e.kind === "clinic"), 2000);
  const secondTests = jobAnswer.parse(await (await h.ask("/api/job/clinic", { body: testsBody })).json());
  expect(secondTests.code).toBeUndefined();
  expect(counts["read.tests_fill"]).toBe(1);

  // 3) Fast (<50ms) read.tests_fill: delivered immediately on first ask with one call.
  slowMs = 0;
  const fastTests = jobAnswer.parse(await (await h.ask("/api/job/clinic", { body: { input: { student: PUPILS.vega.key, day: TODAY }, edits: { read_tests_fill: true } } })).json());
  expect(fastTests.code).toBeUndefined();
  expect(counts["read.tests_fill"]).toBe(2);
});

test("K17.5 a refused offline press is synced to disk before the answer, so a kill cannot run it again", async () => {
  const h = await openHouse();
  const section = sectionStateKey(PUPILS.mira.key, "ZZ01|12|1"), id = `section_state:${section}`;
  const openItems = [answerKey(SITTINGS.mira_mid, 5), answerKey(SITTINGS.mira_new, 1)];
  const said = { proposal_by: "nobody", seen: [], options: ["done", "open"], blind: false, on_paper_first: false, expected: "x", check_on: "2027-02-22" } as const;

  // Delay journal.end slightly (as when a previous rewrite/write is in flight) to expose that #tell does not await end(t).
  const journal = h.service.presses.o.journal, realEnd = journal.end.bind(journal);
  let synced = false;
  journal.end = async (t, sync = false) => {
    if (t.tap === "tap-k17-5-refused") {
      await Bun.sleep(40);
      if (sync) synced = true;
    }
    await realEnd(t, sync);
  };

  // `judge_section: done` is offline-eligible, produces a batch written to taps.jsonl, and is refused by the store (`items_open`).
  const refusedPress = pressSchema.parse({
    do: "judge_section", tap: "tap-k17-5-refused", at: timeAt(1), device: "phone",
    saw: { [id]: h.revision(id) }, decided: said,
    section_state: section, verdict: "done", on: TODAY, with_items: [],
  });
  const ans = await h.press(refusedPress);
  expect(ans).toMatchObject({ is: "refused", code: "items_open" });

  // Snapshot taps.jsonl at the exact moment the service answers, as if SIGKILL hit before any background flush.
  const tapsPath = join(h.settings.state, "taps.jsonl");
  const snapshot = readFileSync(tapsPath, "utf8");
  expect(synced).toBe(true);
  expect(snapshot).toContain('"answer"');
  // Now waive both open items so the previously refused press would succeed if replayed.
  for (const [i, item] of openItems.entries()) {
    expect(await h.press(pressSchema.parse({
      do: "judge_item", tap: `tap-k17-5-waive-${i}`, at: timeAt(2), device: "pc",
      saw: { [`attempt_item:${item}`]: h.revision(`attempt_item:${item}`) },
      decided: { ...said, reason_code: "no_time" }, attempt_item: item, verdict: "waived", solved_again: false,
    }))).toMatchObject({ is: "kept" });
  }
  await h.service.stop();
  writeFileSync(tapsPath, snapshot);
  await h.open();
  await until("queue empty after kill", () => h.service.presses.waiting === 0);
  // The refused press must NOT have been replayed after the kill.
  expect(h.behind.play.get("section_state", section)?.props["state"]).toBe("open");
});

test("K17.2 a second restore before the next beat is still seen", async () => {
  const h = await openHouse({ beatMs: 120 });
  const ont = h.behind.store as MemoryOnt;
  expect(await h.press(note("before restore 1", "tap-k17-2-a"))).toMatchObject({ is: "kept" });

  // Restore #1 to an older dump (without tap-k17-2-a, lower seq).
  ont.m = (memory(h.clock).store as MemoryOnt).m;
  ont.seq = 90;
  await until("service notices restore 1", async () => (await h.board()).store === "restored", 2000);

  // Runner finishes restore #1 (writing store_restore r-1 and journal line after since),
  // AND before the next beat a second restore brings back the dump again (so r-1 is gone from the store).
  h.runner({ at: timeAt(10), is: "restored", since: timeAt(0), restore: "r-k17-1" });
  ont.m = (memory(h.clock).store as MemoryOnt).m;
  ont.seq = 90;

  // Let several beats pass: the service must stay restored and refuse to keep new presses.
  await Bun.sleep(350);
  expect((await h.board()).store).toBe("restored");
  expect(await h.press(note("during restore 2", "tap-k17-2-b"))).toMatchObject({ is: "not_kept" });
});

test("K17.3 a restore is not missed when presses arrive within the beat window", async () => {
  const h = await openHouse({ beatMs: 250 });
  const ont = h.behind.store as MemoryOnt;
  // Wait for at least one quiet beat to establish seen/most after rules.begin().
  await Bun.sleep(300);
  const dumpSeq = ont.seq;

  // Press 1 is kept, then within the 250ms beat window the store is restored to the pre-press dump,
  // and two new presses arrive so seq > most before the next beat fires.
  expect(await h.press(note("lost press", "tap-k17-3-lost"))).toMatchObject({ is: "kept" });
  ont.m = (memory(h.clock).store as MemoryOnt).m;
  ont.seq = dumpSeq;
  expect(await h.press(note("after restore 1", "tap-k17-3-after1"))).toMatchObject({ is: "kept" });
  expect(await h.press(note("after restore 2", "tap-k17-3-after2"))).toMatchObject({ is: "kept" });

  await until("beat catches restore despite presses raising seq >= most", async () => (await h.board()).store === "restored", 2000);
  expect(await h.press(note("blocked after restore", "tap-k17-3-blocked"))).toMatchObject({ is: "not_kept" });
});

test("K17.7 two devices on one exam paper: a mark_unsolved from the first is not overwritten in silence by the second", async () => {
  const h = await openHouse();
  // A draft takes no marks (contract R35): the exam is on paper before.
  expect(h.behind.play.batch({ request_id: "k17-7-printed", actions: [{ request_id: "1", action_type: "move_paper", parameters: { this: storeRef("paper", EXAM), state: "printed" } }] }, timeAt(0))).toMatchObject({ ok: true });
  // First mark Vega's exam paper with #1 wrong (unsolved: false).
  expect(await h.press(pressSchema.parse({
    do: "mark_paper", tap: "tap-k17-7-init", at: timeAt(1), device: "pc", saw: {},
    papers: [EXAM], student: PUPILS.vega.key, on: TODAY, items_total: 3,
    wrong: [{ number: 1, blank: false, unsolved: false }],
  }))).toMatchObject({ is: "kept" });
  const sitting = ownKey("tap-k17-7-init"), sittingId = `sitting:${sitting}`, itemKey1 = answerKey(sitting, 1);
  const r1 = h.revision(sittingId);
  expect(r1).not.toBe("");

  // Device 1 (pc) marks #1 as unsolved ("did not try it" / stayed unsolved after talk).
  expect(await h.press(pressSchema.parse({
    do: "mark_paper", tap: "tap-k17-7-dev1", at: timeAt(2), device: "pc", saw: { [sittingId]: r1 },
    papers: [EXAM], student: PUPILS.vega.key, on: TODAY, items_total: 3,
    wrong: [{ number: 1, blank: false, unsolved: true }], correction: "new_fact",
  }))).toMatchObject({ is: "kept" });
  expect(h.behind.play.get("attempt_item", itemKey1)?.props["unsolved"]).toBe(true);

  // Device 2 (phone), still holding stale revision r1, tries to save with unsolved: false.
  // It must receive a question instead of silently overwriting Device 1's mark.
  expect(await h.press(pressSchema.parse({
    do: "mark_paper", tap: "tap-k17-7-dev2", at: timeAt(3), device: "phone", saw: { [sittingId]: r1 },
    papers: [EXAM], student: PUPILS.vega.key, on: TODAY, items_total: 3,
    wrong: [{ number: 1, blank: false, unsolved: false }], correction: "typo",
  }))).toMatchObject({ is: "question", code: "changed_since" });
  expect(h.behind.play.get("attempt_item", itemKey1)?.props["unsolved"]).toBe(true);
});

test("K17.6 a phone approval never counts the pages of the PC's view", async () => {
  const ops: OpAnswers = {
    ask: async (c): Promise<Outcome> => {
      if (c.op === "dailyrecord.get") return { is: "ok", data: { records: [{ lessonDate: c.input["day"], recordStatus: "observed", reportState: "not_created", fields: [] }] } };
      return { is: "refused", code: "read_failed" };
    },
    others: async () => ({}),
  };
  const h = await openHouse({ ops, draft: undefined, there: undefined });
  const rec = recordKey(PUPILS.vega.key, TODAY), recId = `lesson_record:${rec}`;
  expect(await h.press(pressSchema.parse({
    do: "write_record", tap: "tap-k17-6-write", at: timeAt(1), device: "pc", saw: { [recId]: "" },
    student: PUPILS.vega.key, day: TODAY,
    text: { progress: "- Common divisors", homework: "- step 1", lesson_memo: "- Quiet", attendance: "Y" },
  }))).toMatchObject({ is: "kept" });

  // Open ONLY the PC view (1 page).
  const pc = jobAnswer.parse(await (await h.ask("/api/job/daily_record", {
    body: { input: { student: PUPILS.vega.key, day: TODAY }, size: "pc" },
  })).json());
  expect(pc.code).toBeUndefined();
  expect(pc.view.pages.length).toBe(1);

  // A phone approval claiming pages_shown: 1 must NOT borrow the PC's 1-page view.
  const said = { proposal_by: "nobody", seen: [], options: ["save"], blind: false, on_paper_first: false } as const;
  const phoneWithoutView = await h.press(pressSchema.parse({
    ...pc.press, pages_shown: 1, saw: pc.saw, tap: "tap-k17-6-phone-1", at: timeAt(2), device: "phone", decided: said,
  }));
  expect(phoneWithoutView).toMatchObject({ is: "refused", code: "draft_missing" });

  // Once the phone opens its own view (>1 pages), pages_shown: 1 is refused with page_not_shown, and all pages are kept.
  const phone = jobAnswer.parse(await (await h.ask("/api/job/daily_record", {
    body: { input: { student: PUPILS.vega.key, day: TODAY }, size: "phone" },
  })).json());
  expect(phone.view.pages.length).toBeGreaterThan(1);
  expect(await h.press(pressSchema.parse({
    ...phone.press, pages_shown: 1, saw: phone.saw, tap: "tap-k17-6-phone-2", at: timeAt(3), device: "phone", decided: said,
  }))).toMatchObject({ is: "refused", code: "page_not_shown" });
  expect(await h.press(pressSchema.parse({
    ...phone.press, pages_shown: phone.view.pages.length, saw: phone.saw, tap: "tap-k17-6-phone-3", at: timeAt(4), device: "phone", decided: said,
  }))).toMatchObject({ is: "kept" });
});

test("K17.10 after midnight a reconnecting unnamed page receives the new day's full board, not diffs on the old day", async () => {
  const h = await openHouse();
  // Pre-load tomorrow's board on Day 1 so boards.since(2027-01-12|1) is earlier than Day 1's last event.
  expect((await h.ask("/api/board?day=2027-01-12&part=1")).status).toBe(200);
  // Unnamed-day ("today") page opens on TODAY (2027-01-11).
  const p = await new Page(h, 1, null).come();
  await until("page has initial board", () => p.got.some((e) => e.is === "board" && e.board.day === TODAY), 2000);
  // Receive an event on TODAY so p.last is in events.#kept and > boards.since(2027-01-12|1).
  expect(await h.press(pressSchema.parse({ ...note("day 1 note", "tap-k17-10-d1"), student: PUPILS.vega.key }))).toMatchObject({ is: "kept" });
  await until("page gets day 1 diff", () => p.got.some((e) => e.is === "rows"), 2000);
  await p.leave();
  const lastDay1 = p.last;

  // Cross midnight to 2027-01-12 (Tuesday), let a press happen on the new day, then reconnect with yesterday's Last-Event-Id.
  h.min += 24 * 60;
  await Bun.sleep(150);
  expect(await h.press(pressSchema.parse({ ...note("day 2 note", "tap-k17-10-d2"), student: PUPILS.altair.key }))).toMatchObject({ is: "kept" });
  p.got.length = 0;
  await p.come(lastDay1);
  await until("reconnecting page gets new day's board", () => p.got.some((e) => e.is === "board" && e.board.day === "2027-01-12"), 2000);
  expect(p.got.some((e) => e.is === "board" && e.board.day === "2027-01-12")).toBe(true);
  await p.leave();
});

test("K17.8 after a change of class a pupil does not count as new on the first day of the new class", async () => {
  const ops: OpAnswers = {
    ask: async (c): Promise<Outcome> => {
      if (c.op === "dailyrecord.get") return { is: "ok", data: { records: [{ lessonDate: c.input["day"], recordStatus: "observed", reportState: "not_created", fields: [] }] } };
      return { is: "refused", code: "read_failed" };
    },
    others: async () => ({}),
  };
  const h = await openHouse({ ops, draft: undefined, there: undefined });
  // Vega's original enrollment started on 2026-11-02. Change Vega's class starting TODAY (2027-01-11).
  const enrollments = h.behind.play.fn("sql_enrollments", { student: PUPILS.vega.key }) as { key: string; revision: string; from_on: string }[];
  expect(enrollments).toHaveLength(1);
  const old = enrollments[0]!;
  expect(old.from_on).toBe(PUPILS.vega.from);

  expect(await h.press(pressSchema.parse({
    do: "join_class", tap: "tap-k17-8-join", at: timeAt(1), device: "pc",
    saw: { [`student:${PUPILS.vega.key}`]: h.revision(`student:${PUPILS.vega.key}`), [`enrollment:${old.key}`]: old.revision },
    student: PUPILS.vega.key, ends: old.key, class_label: "M1-B", part: 2, weekdays: ["mon", "thu"], from_on: TODAY,
  }))).toMatchObject({ is: "kept" });

  // Write a record on TODAY (first day of the new class) WITH previous_homework grade "4".
  const rec = recordKey(PUPILS.vega.key, TODAY), recId = `lesson_record:${rec}`;
  expect(await h.press(pressSchema.parse({
    do: "write_record", tap: "tap-k17-8-write", at: timeAt(2), device: "pc", saw: { [recId]: "" },
    student: PUPILS.vega.key, day: TODAY,
    text: { progress: "- Common divisors", homework: "- step 1", lesson_memo: "", attendance: "Y", previous_homework: "4" },
  }))).toMatchObject({ is: "kept" });

  // Draft and approve the record: must NOT stop with first_day_has_no_homework_grade.
  const v = jobAnswer.parse(await (await h.ask("/api/job/daily_record", {
    body: { input: { student: PUPILS.vega.key, day: TODAY }, size: "pc" },
  })).json());
  expect(v.code).toBeUndefined();
  expect(v.view.presses[0]?.off).toBeUndefined();
  const said = { proposal_by: "nobody", seen: [], options: ["save"], blind: false, on_paper_first: false } as const;
  expect(await h.press(pressSchema.parse({
    ...v.press, pages_shown: v.view.pages.length, saw: v.saw, tap: "tap-k17-8-save", at: timeAt(3), device: "pc", decided: said,
  }))).toMatchObject({ is: "kept" });

  // Also guard contract/schema/functions.ts `FIRST`: items opened before TODAY but after 2026-11-02 stay early: 0.
  const rows = h.behind.play.fn("sql_board", { students: [PUPILS.vega.key], today: TODAY, recent: "2027-01-04" }) as { part: string; key: string; early: number }[];
  const afterItems = rows.filter((r) => r.part === "item" && r.key.startsWith(`${SITTINGS.vega_after}|`));
  expect(afterItems.length).toBeGreaterThan(0);
  expect(afterItems.every((r) => r.early === 0)).toBe(true);
});

test("K17.11 a finished reading is delivered with what the store holds now: words kept in between are never missing from the draft", async () => {
  let slowMs = 80;
  const asked: Record<string, number> = {};
  const ops: OpAnswers = {
    ask: async (c): Promise<Outcome> => { asked[c.op] = (asked[c.op] ?? 0) + 1; if (slowMs) await Bun.sleep(slowMs); return { is: "ok", data: { records: [] } }; },
    others: async () => { if (slowMs) await Bun.sleep(slowMs); return {}; },
  };
  const h = await openHouse({ ops, draft: undefined, there: undefined }), page = await h.page().come(), id = `lesson_record:${recordKey(PUPILS.vega.key, TODAY)}`;
  const open = async () => jobAnswer.parse(await (await h.ask("/api/job/daily_record", { body: { input: { student: PUPILS.vega.key, day: TODAY }, edits: {} } })).json());
  const first = await open();
  expect(first.code).toBe("reading");
  await until("the reading is there", () => page.got.some((e) => e.is === "job" && e.kind === "daily_record"), 4000);
  expect(await h.press(pressSchema.parse({ do: "write_record", tap: "tap-k17-11-memo", at: timeAt(1), device: "pc", saw: { [id]: h.revision(id) }, student: PUPILS.vega.key, day: TODAY, text: { lesson_memo: "Kept while it was read" }, own_fields: ["lesson_memo"] }))).toMatchObject({ is: "kept" });
  slowMs = 0;
  const then = await open();
  expect(JSON.stringify(then.view)).toContain("Kept while it was read");
  expect(then.saw?.[id]).toBe(h.revision(id));
});
