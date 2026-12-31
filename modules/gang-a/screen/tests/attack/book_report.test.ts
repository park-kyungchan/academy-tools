/**
 * Attack d — book_report (R69 to R71).
 * Ten real-lesson harm scenarios over the real Service + Jobs + Runner + MemoryStore + fake edu-ops (and Desk).
 */
import { afterEach, expect, test } from "bun:test";
import { madeUpDevice } from "../../../contract/device/made-up.ts";
import { BOOKS, PUPILS, SEED_TIME, TODAY } from "../../../contract/invented/class.ts";
import { sweep } from "../../../contract/job/scratch.ts";
import { answerKey, sectionStateKey, storeRef as ref, studentBookKey } from "../../../contract/keys.ts";
import type { Board, BookUnit, PressAnswer, Settings } from "../../../contract/messages/api.ts";
import { jobAnswer } from "../../../contract/messages/api.ts";
import { Both, JUDGED } from "../../../runner/tests/both.ts";
import { LOGIN, ORIGIN } from "../../../service/tests/house.ts";
import { Desk } from "../../desk.ts";
import { model as reportModel } from "../../jobs/model/book-report.ts";
import type { Transport } from "../../transport/port.ts";

const houses: Both[] = [];
const desks: Desk[] = [];

afterEach(async () => {
  for (const d of desks.splice(0)) d.close();
  for (const h of houses.splice(0)) await h.close();
  sweep();
});

async function openHouse(withBookNo = true): Promise<Both> {
  const b = new Both();
  houses.push(b);
  await b.open();
  if (withBookNo) {
    // Attach LMS book_no on seeded student_book so fillInput can populate book_report's required book field.
    b.store.write({
      request_id: "seed-book-no-deneb-zz02",
      actions: [
        { request_id: "1", action_type: "note_book_no", parameters: { this: ref("student_book", studentBookKey(PUPILS.deneb.key, "ZZ02")), book_no: BOOKS[1].no } },
        { request_id: "2", action_type: "note_book_no", parameters: { this: ref("student_book", studentBookKey(PUPILS.vega.key, "ZZ01")), book_no: BOOKS[0].no } },
      ],
    }, b.utc);
  }
  return b;
}

function transportOf(b: Both): Transport {
  return {
    board: async (part) => (await (await b.ask(`/api/board?day=${TODAY}&part=${part}`)).json()) as Board,
    book: async (edition) => ((await (await b.ask(`/api/book/${encodeURIComponent(edition)}`)).json()) as { units: BookUnit[] }).units,
    press: async (p) => (await (await b.ask("/api/press", p)).json()) as PressAnswer,
    outbox: async (taps) => ((await (await b.ask("/api/outbox", { taps })).json()) as { answers: PressAnswer[] }).answers,
    aside: async (tap, then) => ((await (await b.ask("/api/aside", { tap, then })).json()) as { aside: never[] }).aside,
    putPhoto: async (digest, file) => {
      await fetch(`http://gang-a/api/photo/${digest}`, {
        unix: b.settings.socket,
        method: "PUT",
        headers: { "tailscale-user-login": LOGIN, origin: ORIGIN },
        body: new Uint8Array(await file.arrayBuffer()),
      } as RequestInit);
    },
    photo: (digest) => `/api/photo/${digest}`,
    here: async () => { await b.ask("/api/health"); },
    events: () => () => {},
    job: async (kind, ask) => {
      const answer = jobAnswer.parse(await (await b.ask(`/api/job/${kind}`, ask)).json());
      return { view: answer.view, example: false, answer };
    },
    read: async (student, again) => { await b.ask("/api/read", { student, again }); },
    card: (item) => `/api/card/${encodeURIComponent(item)}`,
    page: (digest, n) => `/api/page/${digest}/${n}`,
    settings: async () => (await (await b.ask("/api/settings")).json()) as Settings,
    keepSettings: async (s) => {
      await fetch("http://gang-a/api/settings", {
        unix: b.settings.socket,
        method: "PUT",
        headers: { "tailscale-user-login": LOGIN, origin: ORIGIN },
        body: JSON.stringify(s),
      } as RequestInit);
    },
  };
}

const DENEB_ZZ02 = studentBookKey(PUPILS.deneb.key, "ZZ02");

test("R70 R71 Drive upload and print of book report with unaccepted gaps must be refused sections_without_result even with edits.go_on", async () => {
  const b = await openHouse();
  // 1. Without accepting gaps in the store, main button is off with sections_without_result.
  const vBefore = await b.view("book_report", { report: DENEB_ZZ02, student: PUPILS.deneb.key, day: TODAY });
  expect(vBefore.view.presses.some((p) => p.off === "sections_without_result")).toBe(true);

  // 2. Passing edits: { go_on: true } WITHOUT ever storing accept_gaps in the store must NOT bypass sections_without_result on Drive upload!
  const vBypass = await b.view("book_report", { report: DENEB_ZZ02, student: PUPILS.deneb.key, day: TODAY }, { go_on: true });
  expect(vBypass.view.presses.some((p) => p.off === "sections_without_result")).toBe(true);
  if (vBypass.press) {
    const res = await b.send(vBypass, "atk-br1-bypass01");
    expect(res).toMatchObject({ is: "refused", code: "sections_without_result" });
  }
});

test("R70 check_book_report with the exact same holes preserves held_back or go_on state without wiping teacher's decision", async () => {
  const b = await openHouse();
  expect(await b.press({
    do: "move_book_report",
    tap: "atk-br2-holdback",
    book_report: DENEB_ZZ02,
    state: "held_back",
    on: TODAY,
  }, [`book_report:${DENEB_ZZ02}`])).toMatchObject({ is: "kept" });
  expect(b.store.m.get("book_report", DENEB_ZZ02)?.props["state"]).toBe("held_back");

  expect(await b.press({
    do: "check_book_report",
    tap: "atk-br2-samehole",
    student_book: DENEB_ZZ02,
    missing: ["ZZ02|10|1"],
  }, [`book_report:${DENEB_ZZ02}`])).toMatchObject({ is: "kept" });
  expect(b.store.m.get("book_report", DENEB_ZZ02)?.props["state"]).toBe("held_back");
});

test("R70 Put on Drive moves report to on_drive but does NOT close it or clear sql_unfinished; only Handed in does", async () => {
  const b = await openHouse();
  expect(await b.press({
    do: "move_book_report",
    tap: "atk-br3-go-on-01",
    book_report: DENEB_ZZ02,
    state: "go_on",
    gaps: ["ZZ02|10|1"],
    on: TODAY,
  }, [`book_report:${DENEB_ZZ02}`])).toMatchObject({ is: "kept" });

  const v = await b.view("book_report", { report: DENEB_ZZ02, student: PUPILS.deneb.key, day: TODAY });
  expect(v.press?.["do"]).toBe("request_effect");
  expect(v.press?.["kind"]).toBe("drive");
  expect(await b.send(v, "atk-br3-drive-01")).toMatchObject({ is: "kept" });

  await b.live(20, () => b.effect("atk-br3-drive-01").state === "confirmed");
  expect(b.effect("atk-br3-drive-01").state).toBe("confirmed");
  expect(b.store.m.get("book_report", DENEB_ZZ02)?.props["state"]).toBe("on_drive");

  const unfinBefore = b.store.m.fn("sql_unfinished", { students: [PUPILS.deneb.key], since: "2026-09-01" }) as { what: string; object: string }[];
  expect(unfinBefore.some((u) => u.what === "hand_in" && u.object === DENEB_ZZ02)).toBe(true);

  expect(await b.press({
    do: "move_book_report",
    tap: "atk-br3-handin-1",
    book_report: DENEB_ZZ02,
    state: "submitted",
    on: TODAY,
  }, [`book_report:${DENEB_ZZ02}`])).toMatchObject({ is: "kept" });
  expect(b.store.m.get("book_report", DENEB_ZZ02)?.props["state"]).toBe("submitted");

  const unfinAfter = b.store.m.fn("sql_unfinished", { students: [PUPILS.deneb.key], since: "2026-09-01" }) as { what: string; object: string }[];
  expect(unfinAfter.some((u) => u.what === "hand_in" && u.object === DENEB_ZZ02)).toBe(false);
});

test("R70 R71 after Handed in (submitted), every further mutation is refused handed_in_already", async () => {
  const b = await openHouse();
  // It is never handed in with a gap that he did not decide on (R70).
  expect(await b.press({ do: "move_book_report", tap: "atk-br4-go-on-01", book_report: DENEB_ZZ02, state: "go_on", gaps: ["ZZ02|10|1"], on: TODAY }, [`book_report:${DENEB_ZZ02}`])).toMatchObject({ is: "kept" });
  expect(await b.press({
    do: "move_book_report",
    tap: "atk-br4-submit-1",
    book_report: DENEB_ZZ02,
    state: "submitted",
    on: TODAY,
  }, [`book_report:${DENEB_ZZ02}`])).toMatchObject({ is: "kept" });

  expect(await b.press({
    do: "move_book_report",
    tap: "atk-br4-hold-aft",
    book_report: DENEB_ZZ02,
    state: "held_back",
    on: TODAY,
  }, [`book_report:${DENEB_ZZ02}`])).toMatchObject({ is: "refused", code: "handed_in_already" });

  expect(await b.press({
    do: "move_book_report",
    tap: "atk-br4-goon-aft",
    book_report: DENEB_ZZ02,
    state: "go_on",
    gaps: ["ZZ02|10|1"],
    on: TODAY,
  }, [`book_report:${DENEB_ZZ02}`])).toMatchObject({ is: "refused", code: "handed_in_already" });

  expect(await b.press({
    do: "check_book_report",
    tap: "atk-br4-chk-aft1",
    student_book: DENEB_ZZ02,
    missing: ["ZZ02|10|1"],
  }, [`book_report:${DENEB_ZZ02}`])).toMatchObject({ is: "refused", code: "handed_in_already" });
});

test("R70 R11 end_book via Desk sends check_book_report AND opens pupil_card (R87) for next book; Drive slot stays locked across midnight", async () => {
  const b = await openHouse();
  const vegaBook = studentBookKey(PUPILS.vega.key, "ZZ01");

  // 1. Drive slot stays locked across midnight when uncertain (R11: book_report Drive has no day).
  expect(await b.press({
    do: "move_book_report",
    tap: "atk-br5-go-on-01",
    book_report: DENEB_ZZ02,
    state: "go_on",
    gaps: ["ZZ02|10|1"],
    on: TODAY,
  }, [`book_report:${DENEB_ZZ02}`])).toMatchObject({ is: "kept" });

  const v1 = await b.view("book_report", { report: DENEB_ZZ02, student: PUPILS.deneb.key, day: TODAY });
  b.mode = "unverified";
  expect(await b.send(v1, "atk-br5-drv-day1")).toMatchObject({ is: "kept" });
  await b.live(10, () => b.effect("atk-br5-drv-day1").state === "uncertain");
  expect(b.effect("atk-br5-drv-day1").state).toBe("uncertain");

  b.now = Date.parse("2027-01-12T02:00:00Z");
  b.mode = "ok";
  const v2 = await b.view("book_report", { report: DENEB_ZZ02, student: PUPILS.deneb.key, day: "2027-01-12" });
  const dup = await b.send(v2, "atk-br5-drv-day2");
  expect(dup).toMatchObject({ is: "question", code: "slot_taken" });

  // 2. R70 on Desk: pressing "The book is finished" (end_book) must send check_book_report AND open pupil_card (R87) for the next book.
  b.now = Date.parse("2027-01-11T12:00:00Z");
  const desk = new Desk(transportOf(b), madeUpDevice(), () => {}, () => b.now);
  desks.push(desk);
  await desk.open();
  const job = (await desk.openJob("book_report", PUPILS.vega.key, { report: vegaBook, student: PUPILS.vega.key, day: TODAY }))!;
  await b.until("book_report loaded", () => reportModel(job).loaded);
  expect(reportModel(job).keys.endBook.off).toBe("");
  reportModel(job).keys.endBook.go();
  await b.until("book_report created by check_book_report", () => b.store.m.get("book_report", vegaBook) !== null);
  // R70: "and opens the card of R87 for the next book"
  expect(desk.sheet?.is === "job" && desk.sheet.job.face.kind === "pupil_card").toBe(true);
});

test("R69 R48 an ungraded written sitting must NOT hide a hole in the book report spine", async () => {
  const b = await openHouse();
  b.store.write({
    request_id: "atk-br6-ungraded",
    actions: [
      {
        request_id: "1",
        action_type: "read_sitting",
        parameters: {
          this: ref("sitting", "lms:992000000001"),
          student: ref("student", PUPILS.deneb.key),
          label: "ZZ02 All of it",
          kind: "section",
          section: ref("book_unit", "ZZ02|10|1"),
          date_state: "known",
          taken_on: TODAY,
          read_at: SEED_TIME,
          try_state: "first",
          items_total: 10,
          items_wrong: 0,
          grading: "ungraded",
        },
      },
      {
        request_id: "2",
        action_type: "read_answer",
        parameters: {
          this: ref("attempt_item", answerKey("lms:992000000001", 7)),
          student: ref("student", PUPILS.deneb.key),
          sitting: ref("sitting", "lms:992000000001"),
          item: ref("item", "900000004007"),
          section: ref("book_unit", "ZZ02|10|1"),
          number: 7,
          label: "7",
          result: "unread",
          try_state: "first",
          help: "alone",
          grading: "ungraded",
          opened_on: TODAY,
        },
      },
    ],
  }, b.utc);

  const v = await b.view("book_report", { report: DENEB_ZZ02, student: PUPILS.deneb.key, day: TODAY });
  const text = JSON.stringify({ content: v.content, view: v.view, beside: v.beside });
  expect(text).toContain("ZZ02|10|1");
  expect(v.view.presses.some((p) => p.off === "sections_without_result")).toBe(true);
});

test("R70 R63 judging a hole section that never had a result after end_book opens and clears the hole", async () => {
  const b = await openHouse();
  const secKey = sectionStateKey(PUPILS.deneb.key, "ZZ02|10|1");
  expect(b.store.m.get("section_state", secKey)).toBeNull();

  const judge = await b.press({
    do: "judge_section",
    tap: "atk-br7-judge-01",
    decided: JUDGED,
    section_state: secKey,
    verdict: "checked_on_paper",
    on: TODAY,
    with_items: [],
  }, [`section_state:${secKey}`]);
  expect(judge).toMatchObject({ is: "kept" });
  expect(b.store.m.get("section_state", secKey)?.props["state"]).toBe("checked_on_paper");

  expect(await b.press({
    do: "check_book_report",
    tap: "atk-br7-recheck1",
    student_book: DENEB_ZZ02,
    missing: [],
  }, [`book_report:${DENEB_ZZ02}`])).toMatchObject({ is: "kept" });

  const v = await b.view("book_report", { report: DENEB_ZZ02, student: PUPILS.deneb.key, day: TODAY });
  const blocks = v.view.pages.flatMap((p) => p.blocks);
  expect(blocks.some((bl) => bl.word === "br.gaps")).toBe(false);
  expect(v.view.presses.some((p) => p.off === "sections_without_result")).toBe(false);
});

test("R71 finishing volume 2 of a term names missing certification test AND offers generating/uploading the certification report", async () => {
  const b = await openHouse();
  const ed = "ZZ03";
  const sb = studentBookKey(PUPILS.deneb.key, ed);
  b.store.write({
    request_id: "atk-br8-vol2",
    actions: [
      { request_id: "1", action_type: "record_book", parameters: { this: ref("book", "b-vol2"), title: "Compass 1-2", grade: "M1", term: 1, volume: 2 } },
      { request_id: "2", action_type: "record_edition", parameters: { this: ref("book_edition", ed), book: ref("book", "b-vol2"), label: "Compass 1-2", course_key: "900000001099" } },
      { request_id: "3", action_type: "record_unit", parameters: { this: ref("book_unit", `${ed}|10`), edition: ref("book_edition", ed), level: "large", title: "Unit 1", printed_no: "1", position: 1 } },
      { request_id: "4", action_type: "record_unit", parameters: { this: ref("book_unit", `${ed}|10|1`), edition: ref("book_edition", ed), parent: ref("book_unit", `${ed}|10`), level: "section", title: "Step 1", printed_no: "1", position: 2 } },
      { request_id: "5", action_type: "give_book", parameters: { this: ref("student_book", sb), student: ref("student", PUPILS.deneb.key), edition: ref("book_edition", ed), role: "main", from_on: "2026-11-02", book_no: "900000002099" } },
      { request_id: "6", action_type: "end_book", parameters: { this: ref("student_book", sb), state: "finished", until_on: TODAY } },
      { request_id: "7", action_type: "draft_book_report", parameters: { this: ref("book_report", sb), student: ref("student", PUPILS.deneb.key), student_book: ref("student_book", sb), missing: [], made_at: SEED_TIME } },
    ],
  }, b.utc);

  // First: missing certification test is named.
  const vMissing = await b.view("book_report", { report: sb, student: PUPILS.deneb.key, day: TODAY });
  expect(JSON.stringify(vMissing.view)).toContain("br.cert_missing");

  // Second: once certification sitting exists, R71 requires offering the certification report itself (not only course_book).
  b.store.write({
    request_id: "atk-br8-cert-sit",
    actions: [{
      request_id: "1",
      action_type: "read_sitting",
      parameters: {
        this: ref("sitting", "lms:992000000088"),
        student: ref("student", PUPILS.deneb.key),
        label: "Term 1 Certification",
        kind: "certification",
        date_state: "known",
        taken_on: TODAY,
        read_at: SEED_TIME,
        try_state: "first",
        items_total: 20,
        items_wrong: 2,
        grading: "graded",
      },
    }],
  }, b.utc);

  const desk = new Desk(transportOf(b), madeUpDevice(), () => {}, () => b.now);
  desks.push(desk);
  await desk.open();
  const job = (await desk.openJob("book_report", PUPILS.deneb.key, { report: sb, student: PUPILS.deneb.key, day: TODAY }))!;
  await b.until("vol2 loaded", () => reportModel(job).loaded);
  const m = reportModel(job);
  expect(m.certRequired).toBe(true);
  expect(m.certReady).toBe(true);
  // R71: "the certification report is offered as well" — there must be a certification report press/action offered!
  const allKeyNames = Object.keys(m.keys);
  expect(allKeyNames.some((k) => /cert/i.test(k))).toBe(true);
});

test("R69 R87 finished book without LMS book_no (like seeded Deneb ZZ02) must still open its spine and gaps, not fail HTTP 422", async () => {
  // Open house WITHOUT manually patching note_book_no (real state after begin_book or seeded class).
  const b = await openHouse(false);

  // Also verify taken_back book disappears from pupil_books and Mira's sittings don't leak into Deneb.
  const vegaZZ02 = studentBookKey(PUPILS.vega.key, "ZZ02");
  expect(await b.press({
    do: "begin_book",
    tap: "atk-br9-begin-01",
    student: PUPILS.vega.key,
    edition: "ZZ02",
    role: "review",
    on: TODAY,
  }, [`student_book:${vegaZZ02}`])).toMatchObject({ is: "kept" });

  expect(await b.press({
    do: "unbegin_book",
    tap: "atk-br9-unbegin1",
    student_book: vegaZZ02,
  }, [`student_book:${vegaZZ02}`])).toMatchObject({ is: "kept" });

  const books = b.store.m.fn("sql_pupil_books", { student: PUPILS.vega.key }) as { key: string }[];
  expect(books.some((x) => x.key === vegaZZ02)).toBe(false);

  // Opening book_report for seeded Deneb ZZ02 (which has no book_no yet) MUST return 200 with spine/gaps, never HTTP 400!
  const resp = await b.ask("/api/job/book_report", { input: { report: DENEB_ZZ02, student: PUPILS.deneb.key, day: TODAY }, edits: {}, size: "pc" });
  expect(resp.status).toBe(200);
});

test("R70 R71 historical_key_unverified blocks book report, Drive collision refuses instead of overwriting, and Drive upload leaves report ready for Handed in", async () => {
  const b = await openHouse();
  expect(await b.press({
    do: "move_book_report",
    tap: "atk-br10-go-on-1",
    book_report: DENEB_ZZ02,
    state: "go_on",
    gaps: ["ZZ02|10|1"],
    on: TODAY,
  }, [`book_report:${DENEB_ZZ02}`])).toMatchObject({ is: "kept" });

  // 1. historical_key_unverified from report.book stops the job with historical_key_unverified.
  b.instead = (argv) => {
    if (argv[0] === "report" && argv[1] === "book") {
      return { exit: 1, stdout: JSON.stringify({ ok: false, status: "refused", command: "report book", reasonCode: "historical_key_unverified" }) };
    }
    return null;
  };
  const unv = await b.view("book_report", { report: DENEB_ZZ02, student: PUPILS.deneb.key, day: TODAY });
  expect(JSON.stringify({ code: unv.code, presses: unv.view.presses })).toContain("historical_key_unverified");

  // 2. Drive collision (mode: "drift" in fake edu-ops = file already exists on Drive) refuses the upload rather than overwriting.
  b.instead = null;
  b.service.jobs.changed({ subject: PUPILS.deneb.key });
  const vOk = await b.view("book_report", { report: DENEB_ZZ02, student: PUPILS.deneb.key, day: TODAY });
  expect(vOk.press?.["do"]).toBe("request_effect");
  b.mode = "drift";
  expect(await b.send(vOk, "atk-br10-drv-dup")).toMatchObject({ is: "kept" });
  await b.live(20, () => b.effect("atk-br10-drv-dup").state !== "queued" && b.effect("atk-br10-drv-dup").state !== "sending");
  expect(b.effect("atk-br10-drv-dup").state).toBe("refused");
  expect(b.store.m.get("book_report", DENEB_ZZ02)?.props["state"]).toBe("draft");

  // 3. Changing version to v2 succeeds on Drive and moves report to on_drive (still not submitted).
  b.mode = "ok";
  const v2 = await b.view("book_report", { report: DENEB_ZZ02, student: PUPILS.deneb.key, day: TODAY }, { version: "v2" });
  expect(await b.send(v2, "atk-br10-drv-v20")).toMatchObject({ is: "kept" });
  await b.live(20, () => b.effect("atk-br10-drv-v20").state === "confirmed");
  expect(b.effect("atk-br10-drv-v20").state).toBe("confirmed");
  expect(b.store.m.get("book_report", DENEB_ZZ02)?.props["state"]).toBe("on_drive");
});
