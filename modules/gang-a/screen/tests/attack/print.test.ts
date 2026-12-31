/**
 * Adversarial tests for `print` (jobs.md R38 to R44, R90; contract.md R11, R15, R17, R39, R41, R49, R50, R51, R60, R64, R65, R67).
 * Uses the real service (Jobs + Presses + Boards), real MemoryStore, real Runner + Facts, fake edu-ops, and Desk over HTTP.
 */
import { afterAll, afterEach, expect, test } from "bun:test";
import { madeUpDevice } from "../../../contract/device/made-up.ts";
import { approvalDigest } from "../../../contract/effect/approval.ts";
import { EXAM, itemKey, PUPILS, SITTINGS, TEACHER, TODAY } from "../../../contract/invented/class.ts";
import { effectOf } from "../../../contract/job/registry.ts";
import { sweep } from "../../../contract/job/scratch.ts";
import { effectKey, paperKey, studentBookKey } from "../../../contract/keys.ts";
import { asideAnswer, board, book, jobAnswer, outboxAnswer, pressAnswer, readAnswer, settings, type EffectLine } from "../../../contract/messages/api.ts";
import { Rig } from "../../../contract/tests/rig.ts";
import { Both, SAID } from "../../../runner/tests/both.ts";
import { Desk } from "../../desk.ts";
import { FOUND } from "../../jobs-found.ts";
import type { JobAsk, JobShown, Transport } from "../../transport/port.ts";
import { quickPauses } from "../quick.ts";

quickPauses();

const houses: Both[] = [];
afterEach(async () => { for (const h of houses.splice(0)) await h.close(); });
afterAll(sweep);

const DECIDED_CLINIC = { ...SAID, options: ["take", "skip"], expected: "solves similar", check_on: "2027-01-18" } as const;

async function openHouse(): Promise<Both> {
  const h = new Both();
  houses.push(h);
  await h.open();
  return h;
}

function httpTransport(h: Both): Transport {
  const ask = async (path: string, body?: unknown): Promise<unknown> => {
    const r = await h.ask(path, body);
    return r.status === 204 ? undefined : r.json();
  };
  return {
    board: async (part) => board.parse(await ask(`/api/board?day=${TODAY}&part=${part}`)),
    book: async (edition) => book.parse(await ask(`/api/book/${encodeURIComponent(edition)}`)).units,
    press: async (p) => pressAnswer.parse(await ask("/api/press", p)),
    outbox: async (taps) => outboxAnswer.parse(await ask("/api/outbox", { taps })).answers,
    aside: async (tap, then) => asideAnswer.parse(await ask("/api/aside", { tap, then })).aside,
    putPhoto: async () => {},
    photo: (d) => `/api/photo/${d}`,
    here: async () => { await h.ask("/api/health"); },
    events: () => () => {},
    job: async (kind, jobReq: JobAsk): Promise<JobShown> => {
      for (let i = 0; i < 200; i++) {
        const a = jobAnswer.parse(await ask(`/api/job/${kind}`, jobReq));
        if (a.code !== "reading") return { view: a.view, example: false, answer: a };
        await Bun.sleep(10);
      }
      throw new Error(`job ${kind} stayed reading`);
    },
    read: async (student, again) => { readAnswer.parse(await ask("/api/read", { ...(student ? { student } : {}), ...(again ? { again: true } : {}) })); },
    card: (item) => `/api/card/${item}`,
    page: (digest, n) => `/api/page/${digest}/${n}`,
    settings: async () => settings.parse(await ask("/api/settings")),
    keepSettings: async (s) => { await ask("/api/settings", s); },
  };
}

async function makeClinic(h: Both, tap: string, student: string, items: string[], source: string, title = "Clinic sheet"): Promise<string> {
  const a = await h.press({
    do: "choose_clinic", tap, decided: DECIDED_CLINIC, student, kind: "similar_items", occasion: "weak_concept",
    title, sources: [source], items, types: [], dropped: [], on: TODAY,
  });
  expect(a).toMatchObject({ is: "kept" });
  return paperKey(tap);
}

async function makeDailyTest(h: Both, tap: string, student: string, level: "basic" | "advanced", number: string, title: string): Promise<string> {
  const a = await h.press({ do: "take_test", tap, student, unit: "ZZ01|12", level, number, title, on: TODAY });
  expect(a).toMatchObject({ is: "kept" });
  return paperKey(tap);
}

test("1. R43 / contract R41: answer key cannot leak into pupil or class print packet, nor print without teacher subject", async () => {
  const h = await openHouse();
  const pClinic = await makeClinic(h, "atk-pr-c1", PUPILS.mira.key, [itemKey(11), itemKey(12)], SITTINGS.mira_mid);

  // Pupil print renders ONLY student sheets, never role="answer".
  const pupilView = await h.view("print", { subject: PUPILS.mira.key, student: PUPILS.mira.key, day: TODAY, thing: pClinic, papers: [pClinic] }, { printer: "bench" });
  const pupilFiles = (pupilView.content["files"] as { role?: string }[]) ?? [];
  expect(pupilFiles.length).toBeGreaterThan(0);
  expect(pupilFiles.some((f) => f.role === "answer")).toBe(false);

  // Teacher answer print that ALSO names a pupil (`student`) or `papers` MUST be refused (`answer_key_in_print`, contract R41).
  const teacherWithPupil = await h.view("print", { subject: `teacher:${TEACHER}`, student: PUPILS.mira.key, day: TODAY, thing: pClinic }, { printer: "bench" });
  expect(teacherWithPupil.view.presses[0]?.off).toBe("answer_key_in_print");

  const teacherWithPapers = await h.view("print", { subject: `teacher:${TEACHER}`, day: TODAY, thing: pClinic, papers: [pClinic] }, { printer: "bench" });
  expect(teacherWithPapers.view.presses[0]?.off).toBe("answer_key_in_print");

  // Teacher answer print without student/papers succeeds ONLY for `teacher:` and carries `role: "answer"`.
  const teacherOnly = await h.view("print", { subject: `teacher:${TEACHER}`, day: TODAY, thing: pClinic }, { printer: "bench" });
  expect(teacherOnly.view.presses[0]?.off).toBeUndefined();
  expect(((teacherOnly.content["files"] as { role?: string }[]) ?? []).every((f) => f.role === "answer")).toBe(true);

  // Forged direct press sending an answer file under pupil subject with matching digest must be refused by service (`draft_missing`).
  const forgedContent = { files: [{ name: "ans.pdf", sha256: "9".repeat(64), pages: 1, role: "answer" }], sheets: 1, sides: "two-sided-long-edge", color: "color", copies: 1 };
  const forgedDigest = approvalDigest({ kind: "print", subject: PUPILS.mira.key, thing: pClinic, day: TODAY, recipient: "printer:bench", content: forgedContent });
  const direct = await h.press({
    do: "request_effect", tap: "atk-pr-ans-forged", kind: "print", subject: PUPILS.mira.key, student: PUPILS.mira.key,
    thing: pClinic, papers: [pClinic], day: TODAY, recipient: "printer:bench", digest: forgedDigest,
    content: forgedContent, base: "", sheets_total: 1, pages_shown: 1,
  });
  expect(direct).toMatchObject({ is: "refused" });
});

test("2. R44 / R42 / G26: Put on Drive works while print waits (queued) via print job's drive effect, and is refused once print has begun", async () => {
  const h = await openHouse();
  const p1 = await makeClinic(h, "atk-pr-d1", PUPILS.mira.key, [itemKey(11), itemKey(12)], SITTINGS.mira_mid);

  const pv = await h.view("print", { subject: PUPILS.mira.key, student: PUPILS.mira.key, day: TODAY, thing: p1, papers: [p1] }, { printer: "bench" });
  expect(pv.view.presses[0]?.off).toBeUndefined();
  expect(await h.send(pv, "atk-pr-queued-1")).toMatchObject({ is: "kept" });
  expect(h.effect("atk-pr-queued-1").state).toBe("queued");

  // While queued, teacher can cancel (step 1 of R44).
  expect(await h.press({ do: "cancel", tap: "atk-pr-cancel-1", effect: effectKey("atk-pr-queued-1") })).toMatchObject({ is: "kept" });
  expect(h.effect("atk-pr-queued-1").state).toBe("cancelled");

  // Once print has begun (uncertain), cancelling must be refused so Drive cannot bypass sheet counting.
  const pv2 = await h.view("print", { subject: PUPILS.mira.key, student: PUPILS.mira.key, day: TODAY, thing: p1, papers: [p1] }, { printer: "bench" });
  expect(await h.send(pv2, "atk-pr-begun-1")).toMatchObject({ is: "kept" });
  h.mode = "print apply=unverified";
  h.world.printer = { still: 10 };
  await h.live(30, () => h.effect("atk-pr-begun-1").state === "uncertain");
  h.mode = "ok";
  expect(await h.press({ do: "cancel", tap: "atk-pr-cancel-late", effect: effectKey("atk-pr-begun-1") })).toMatchObject({ is: "refused" });

  // R44 / G26: `print` job must carry out a `drive` effect (`effectOf("print", "drive")`) so papers can be put on Drive from Print!
  expect(() => effectOf("print", "drive")).not.toThrow();
});

test("3. R42 / contract R51: uncertain print blocks counting while still printing, requires printer_stopped after 10 min, and partial count leaves paper unprinted", async () => {
  const h = await openHouse();
  const p1 = await makeClinic(h, "atk-pr-u1", PUPILS.mira.key, [itemKey(11), itemKey(12), itemKey(13)], SITTINGS.mira_mid);
  const pv = await h.view("print", { subject: PUPILS.mira.key, student: PUPILS.mira.key, day: TODAY, thing: p1, papers: [p1] }, { printer: "bench" });
  expect(await h.send(pv, "atk-pr-u1-go")).toMatchObject({ is: "kept" });

  h.mode = "print apply=unverified";
  h.world.printer = { still: 50 };
  await h.live(120, () => h.effect("atk-pr-u1-go").state === "uncertain");
  h.mode = "ok";

  expect(await h.press({ do: "count_sheets", tap: "atk-pr-u1-early", effect: effectKey("atk-pr-u1-go"), sheets: 0, printer_stopped: true })).toMatchObject({ is: "refused", code: "keep_reading" });

  h.world.printer = { away: true };
  await h.live(700, () => h.effect("atk-pr-u1-go").askHim);
  expect(h.effect("atk-pr-u1-go").askWhy).toBe("printer_may_still_print");

  expect(await h.press({ do: "count_sheets", tap: "atk-pr-u1-nostop", effect: effectKey("atk-pr-u1-go"), sheets: 0, printer_stopped: false })).toMatchObject({ is: "refused", code: "printer_may_still_print" });

  expect(await h.press({ do: "count_sheets", tap: "atk-pr-u1-zero", effect: effectKey("atk-pr-u1-go"), sheets: 0, printer_stopped: true })).toMatchObject({ is: "kept" });
  expect(h.effect("atk-pr-u1-go").state).toBe("refused");
  expect(h.effect("atk-pr-u1-go").reason).toBe("sheets_missing");
  expect(h.store.m.get("paper", p1)?.props["state"]).not.toBe("printed");
});

test("4. R90 / contract R60, R65: reprinting part of a multi-paper sheet or wrong order is refused (sheet_incomplete), while DailyTest printed beside it reprints alone from 1", async () => {
  const h = await openHouse();
  const c1 = await makeClinic(h, "atk-sh-c1", PUPILS.mira.key, [itemKey(11), itemKey(12)], SITTINGS.mira_mid, "Clinic One");
  const c2 = await makeClinic(h, "atk-sh-c2", PUPILS.mira.key, [itemKey(14), itemKey(15)], SITTINGS.mira_new, "Clinic Two");
  const dt = await makeDailyTest(h, "atk-sh-dt", PUPILS.mira.key, "basic", "940000000101", "DT Basic");

  const pv = await h.view("print", { subject: PUPILS.mira.key, student: PUPILS.mira.key, day: TODAY, thing: c1, papers: [c1, c2, dt] }, { printer: "bench" });
  expect(pv.view.presses[0]?.off).toBeUndefined();
  expect(await h.send(pv, "atk-sh-print-1")).toMatchObject({ is: "kept" });
  await h.live(120, () => h.effect("atk-sh-print-1").state === "confirmed");
  expect(h.effect("atk-sh-print-1").state).toBe("confirmed");

  expect(h.store.m.get("paper", c1)?.props["first_no"]).toBe(1);
  expect(h.store.m.get("paper", c2)?.props["first_no"]).toBe(3);
  expect(h.store.m.get("paper", dt)?.props["first_no"]).toBe(1);

  const pvPartial = await h.view("print", { subject: PUPILS.mira.key, student: PUPILS.mira.key, day: TODAY, thing: c2, papers: [c2] }, { printer: "bench" });
  expect(await h.send(pvPartial, "atk-sh-partial")).toMatchObject({ is: "refused", code: "sheet_incomplete" });

  const pvSwapped = await h.view("print", { subject: PUPILS.mira.key, student: PUPILS.mira.key, day: TODAY, thing: c2, papers: [c2, c1] }, { printer: "bench" });
  expect(await h.send(pvSwapped, "atk-sh-swapped")).toMatchObject({ is: "refused", code: "sheet_incomplete" });

  const pvDt = await h.view("print", { subject: PUPILS.mira.key, student: PUPILS.mira.key, day: TODAY, thing: dt, papers: [dt] }, { printer: "bench" });
  expect(pvDt.view.presses[0]?.off).toBeUndefined();
  expect(await h.send(pvDt, "atk-sh-dt-alone")).toMatchObject({ is: "kept" });
});

test("5. R39 / R40 / G16: print defaults to last confirmed printer + colour/two-sided without edits, and never ignores mono/simplex printer card capabilities", async () => {
  const h = await openHouse();
  const c1 = await makeClinic(h, "atk-def-c1", PUPILS.mira.key, [itemKey(11)], SITTINGS.mira_mid);

  const pvSetup = await h.view("print", { subject: PUPILS.mira.key, student: PUPILS.mira.key, day: TODAY, thing: c1, papers: [c1] }, { printer: "window" });
  expect(pvSetup.content).toMatchObject({ color: "color", sides: "two-sided-long-edge", copies: 1 });
  expect(await h.send(pvSetup, "atk-def-prev")).toMatchObject({ is: "kept" });
  await h.live(60, () => h.effect("atk-def-prev").state === "confirmed");

  // R39 / G16: opening print with NO printer edit (`edits: {}`) must default to the last confirmed printer ("window"), NOT fail with 422!
  const defaultRes = await h.ask("/api/job/print", { input: { subject: PUPILS.mira.key, student: PUPILS.mira.key, day: TODAY, thing: c1, papers: [c1] }, edits: {}, size: "pc" });
  expect(defaultRes.status).toBe(200);

  // R40: printer reporting `color: false, twoSided: false` must surface capability mismatch and never approve `color: "color", sides: "two-sided-long-edge"` silently!
  h.instead = (argv) => {
    if (argv[0] === "print" && argv[1] === "printers") {
      return {
        exit: 0,
        stdout: JSON.stringify({
          ok: true, status: "ok", command: "print printers",
          data: {
            status: "listed",
            printers: [
              { id: "p-12345678", name: "Mono Simplex", default: false, usable: true, whyNot: null, twoSided: false, color: false, ink: [{ name: "Black", percent: 80 }] },
            ],
          },
        }),
      };
    }
    return null;
  };
  h.service.jobs.changed({ subject: PUPILS.mira.key });
  const pvMono = await h.view("print", { subject: PUPILS.mira.key, student: PUPILS.mira.key, day: TODAY, thing: c1, papers: [c1] }, { printer: "p-12345678" });
  expect(pvMono.view.presses[0]?.off !== undefined || pvMono.content["color"] !== "color").toBe(true);
});

test("6. R43 / contract R39: earlier unclear print on another printer (print_earlier_unclear) blocks new print and names what, when, and which printer", async () => {
  const h = await openHouse();
  const c1 = await makeClinic(h, "atk-eu-c1", PUPILS.mira.key, [itemKey(11), itemKey(12)], SITTINGS.mira_mid, "Earlier Clinic Title");

  // Print c1 on "window" and let print apply become uncertain so fake edu-ops holds an unsettled unclear print on "window".
  const pvWin = await h.view("print", { subject: PUPILS.mira.key, student: PUPILS.mira.key, day: TODAY, thing: c1, papers: [c1] }, { printer: "window" });
  expect(await h.send(pvWin, "atk-eu-win")).toMatchObject({ is: "kept" });
  h.mode = "print apply=unverified";
  h.world.printer = {};
  await h.live(120, () => h.effect("atk-eu-win").askHim);
  h.mode = "ok";
  expect(await h.press({ do: "count_sheets", tap: "atk-eu-win-cnt", effect: effectKey("atk-eu-win"), sheets: 0, printer_stopped: true })).toMatchObject({ is: "kept" });
  expect(h.effect("atk-eu-win").state).toBe("refused");

  // Watch service effect events so we capture the `effect` line when `atk-eu-bench` ends refused with `print_earlier_unclear`.
  const seenEffects: EffectLine[] = [];
  const origTell = h.service.events.tell.bind(h.service.events);
  h.service.events.tell = (e) => { if (e.is === "effect") seenEffects.push(e.line); return origTell(e); };

  const pvBench = await h.view("print", { subject: PUPILS.mira.key, student: PUPILS.mira.key, day: TODAY, thing: c1, papers: [c1] }, { printer: "bench" });
  expect(await h.send(pvBench, "atk-eu-bench")).toMatchObject({ is: "kept" });
  const beforeApply = h.ran("print apply");

  await h.live(60, () => h.effect("atk-eu-bench").state === "refused");
  await h.until("refused effect line broadcast", () => seenEffects.some((l) => l.effect === effectKey("atk-eu-bench") && l.state === "refused"));

  expect(h.effect("atk-eu-bench").state).toBe("refused");
  expect(h.effect("atk-eu-bench").reason).toBe("print_earlier_unclear");
  expect(h.ran("print apply")).toBe(beforeApply);

  // R43: "the foot names it (what, when, on which printer) and offers its counts (`came_out`) before any new print."
  const refusedLine = seenEffects.findLast((l) => l.effect === effectKey("atk-eu-bench") && l.state === "refused");
  expect(refusedLine?.earlier?.length).toBeGreaterThan(0);
  const entry = refusedLine!.earlier![0]!;
  expect(entry.what).toBeTruthy();
  expect(entry.when).toBeTruthy();
  expect(entry.printer).toBeTruthy();
});

test("7. R38 / R4 / contract R11, R49: overlapping open print blocks second print even after midnight (slot_taken), and fewer pages_shown is refused (page_not_shown)", async () => {
  const h = await openHouse();
  const c1 = await makeClinic(h, "atk-ov-c1", PUPILS.mira.key, [itemKey(11)], SITTINGS.mira_mid);
  const c2 = await makeClinic(h, "atk-ov-c2", PUPILS.mira.key, [itemKey(14)], SITTINGS.mira_new);

  const pvPhone = await h.view("print", { subject: PUPILS.mira.key, student: PUPILS.mira.key, day: TODAY, thing: c1, papers: [c1, c2] }, { printer: "bench" }, "phone");
  if (pvPhone.view.pages.length > 1) {
    expect(await h.send(pvPhone, "atk-ov-few-pages", { device: "phone", pages_shown: 1 })).toMatchObject({ is: "refused", code: "page_not_shown" });
  }

  h.now = Date.parse("2027-01-11T14:55:00Z");
  const pv = await h.view("print", { subject: PUPILS.mira.key, student: PUPILS.mira.key, day: TODAY, thing: c1, papers: [c1, c2] }, { printer: "bench" });
  expect(await h.send(pv, "atk-ov-p1")).toMatchObject({ is: "kept" });

  h.now = Date.parse("2027-01-11T15:05:00Z");
  const pvNextDay = await h.view("print", { subject: PUPILS.mira.key, student: PUPILS.mira.key, day: "2027-01-12", thing: c2, papers: [c2] }, { printer: "bench" });
  expect(await h.send(pvNextDay, "atk-ov-p2")).toMatchObject({ is: "question", code: "slot_taken" });
});

test("8. R43 / contract R50, R64, R70: printing draft exam (not_chosen_yet), book report with unaccepted gaps (sections_without_result), or contentless paper (paper_has_no_number) is refused", async () => {
  const h = await openHouse();

  // (a) Seeded EXAM is in state `draft`: printing it must refuse (`not_chosen_yet`).
  const pvExam = await h.view("print", { subject: "class:Part 1", day: TODAY, thing: EXAM, papers: [EXAM] }, { printer: "bench" });
  expect(pvExam.code ?? pvExam.view.presses[0]?.off).toBe("not_chosen_yet");

  // (b) Seeded Deneb book report `p-invented-5|ZZ02` has missing section `ZZ02|10|1` with no `go_on` decision.
  // Verify `sections_without_result` via real `print` job + `fromPress` + `MemoryStore` (`Rig`), because `pdfinfo`
  // from poppler-utils is not installed in this container (so runner/others.ts:90 cannot read report PDF page counts).
  const rig = new Rig();
  const repKey = studentBookKey(PUPILS.deneb.key, "ZZ02");
  const repRes = await rig.press(
    "print",
    "atk-unp-rep",
    { subject: PUPILS.deneb.key, student: PUPILS.deneb.key, day: TODAY, thing: `report:${repKey}` },
    { printer: "bench" },
    { files: [{ name: "deneb-report.pdf", sha256: "b".repeat(64), pages: 1, role: "student" }], printers: [{ name: "bench", state: "ready" }], found: [] },
  );
  expect(repRes).toMatchObject({ is: "refused", code: "sections_without_result" });

  // (c) Clinic chosen by LMS types only (items=[], no clinic_attempt, no lms_paper_no): cannot be printed (`paper_has_no_number`).
  expect(await h.press({
    do: "choose_clinic", tap: "atk-unp-c", decided: DECIDED_CLINIC, student: PUPILS.mira.key, kind: "similar_items",
    occasion: "book_or_lesson", title: "LMS only clinic", sources: [SITTINGS.mira_mid], items: [], types: ["900000003002"], per_type: 1, dropped: [], on: TODAY,
  })).toMatchObject({ is: "kept" });
  const pNoNum = paperKey("atk-unp-c");
  const pvNoNum = await h.view("print", { subject: PUPILS.mira.key, student: PUPILS.mira.key, day: TODAY, thing: pNoNum, papers: [pNoNum] }, { printer: "bench" });
  expect(pvNoNum.code ?? pvNoNum.view.presses[0]?.off).toBe("paper_has_no_number");
});

test("9. R8 / contract R15, R17, R53: print gate at first blocks other pupils and open_kind before readback; store restore holds queued print and blocks new prints until seen", async () => {
  const h = await openHouse();
  const cMira = await makeClinic(h, "atk-gt-m1", PUPILS.mira.key, [itemKey(11)], SITTINGS.mira_mid);
  const cAlt = await makeClinic(h, "atk-gt-a1", PUPILS.altair.key, [itemKey(12)], SITTINGS.altair);

  expect(await h.press({ do: "name_first", tap: "atk-gt-nf1", kind: "print", subject: PUPILS.mira.key }, ["effect_gate:print"])).toMatchObject({ is: "kept" });

  const pvAlt = await h.view("print", { subject: PUPILS.altair.key, student: PUPILS.altair.key, day: TODAY, thing: cAlt, papers: [cAlt] }, { printer: "bench" });
  expect(await h.send(pvAlt, "atk-gt-alt-go")).toMatchObject({ is: "refused", code: "kind_first_only" });

  expect(await h.press({ do: "open_kind", tap: "atk-gt-open-early", kind: "print" }, ["effect_gate:print"])).toMatchObject({ is: "refused", code: "first_not_confirmed" });

  const pvMira = await h.view("print", { subject: PUPILS.mira.key, student: PUPILS.mira.key, day: TODAY, thing: cMira, papers: [cMira] }, { printer: "bench" });
  expect(await h.send(pvMira, "atk-gt-mira-1")).toMatchObject({ is: "kept" });
  const dump = h.dump();
  expect(await h.press({ do: "keep_note", tap: "atk-gt-lost-note", kind: "thought", way: "typed", text: "Lost note after dump" })).toMatchObject({ is: "kept" });
  h.restore(dump);

  await h.live(30, () => h.effect("atk-gt-mira-1").state === "refused");
  expect(h.effect("atk-gt-mira-1").reason).toBe("restored");
  expect(h.ran("print apply")).toBe(0);

  const pvMira2 = await h.view("print", { subject: PUPILS.mira.key, student: PUPILS.mira.key, day: TODAY, thing: cMira, papers: [cMira] }, { printer: "bench" });
  expect(await h.send(pvMira2, "atk-gt-mira-2")).toMatchObject({ is: "refused", code: "restore_unseen" });
});

test("10. R38 / R40 / R42 / R44: print screen face (first-page preview, printer card, fanned sheet counter, Drive & phone Ready-for-PC) is built and registered", async () => {
  const h = await openHouse();
  const c1 = await makeClinic(h, "atk-ui-c1", PUPILS.mira.key, [itemKey(11), itemKey(12)], SITTINGS.mira_mid, "한글 클리닉 시험지 가나다라마바사");

  // Part 6 of jobs.md: `screen/jobs/print.ts` must exist in `FOUND` with its own `draw` and `rest` (R38, R40, R42, R44).
  const printFace = FOUND.find((f) => f.kind === "print");
  expect(printFace).toBeDefined();
  expect(printFace?.draw).toBeDefined();
  expect(printFace?.rest).toBeDefined();

  const desk = new Desk(httpTransport(h), madeUpDevice(), () => {}, () => h.now);
  desk.kind = "phone";
  await desk.open();
  const job = await desk.openJob("print", PUPILS.mira.key, { subject: PUPILS.mira.key, student: PUPILS.mira.key, day: TODAY, thing: c1, papers: [c1] });
  expect(job?.shown).not.toBeNull();
});
