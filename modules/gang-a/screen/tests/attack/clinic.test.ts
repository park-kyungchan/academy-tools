/**
 * Adversarial tests for `clinic` (jobs.md R30 to R34, R36, R37, R90, R5, R7, R8, R89; contract.md R11, R22, R23, R35, R42, R47, R50, R60, R63, R67).
 * Uses the real service (Jobs + Presses + Boards), real MemoryStore, real Runner + Facts, fake edu-ops, and Desk over HTTP.
 */
import { afterAll, afterEach, expect, test } from "bun:test";
import { madeUpDevice } from "../../../contract/device/made-up.ts";
import { itemKey, PUPILS, SITTINGS, TODAY } from "../../../contract/invented/class.ts";
import type { ClinicChooserContent } from "../../../contract/job/kinds/clinic.ts";
import { sweep } from "../../../contract/job/scratch.ts";
import { effectKey, paperKey, storeRef as ref } from "../../../contract/keys.ts";
import { asideAnswer, board, book, jobAnswer, outboxAnswer, pressAnswer, readAnswer, settings } from "../../../contract/messages/api.ts";
import { press as pressSchema } from "../../../contract/messages/press.ts";
import { Both, SAID } from "../../../runner/tests/both.ts";
import { Desk } from "../../desk.ts";
import { model as clinicModel } from "../../jobs/model/clinic.ts";
import type { JobAsk, JobShown, Transport } from "../../transport/port.ts";
import { quickPauses } from "../quick.ts";

quickPauses();

const houses: Both[] = [];
afterEach(async () => { for (const h of houses.splice(0)) await h.close(); });
afterAll(sweep);

const DECIDED = { ...SAID, options: ["take", "skip"], expected: "solves clinic", check_on: "2027-01-18" } as const;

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

/** Valid `edu-ops item-bank find` JSON envelope matching `contract/ops/table.ts:84-93`. */
function findEnvelope(items: Record<string, unknown>[], missing: Record<string, unknown> = { nothing: true, types: [] }, leftOut: Record<string, unknown> = {}) {
  return {
    exit: 0,
    stdout: JSON.stringify({
      ok: true,
      status: "ok",
      command: "item-bank find",
      data: {
        items: items.map((x) => ({ text: false, defect: [], ...x })),
        totalCount: items.length,
        missing,
        leftOut,
      },
    }),
  };
}

test("1. R30 / R36: three trays never mix, DailyTest is excluded from default clinic sources until teacher adds it, and cross-kind replacement is refused", async () => {
  const h = await openHouse();
  h.store.write({
    request_id: "atk-cl-dt-seed",
    actions: [
      {
        request_id: "1", action_type: "read_sitting",
        parameters: {
          this: ref("sitting", "lms:919900000001"), student: ref("student", PUPILS.mira.key), label: "DailyTest 기본",
          kind: "daily_test", section: ref("book_unit", "ZZ01|12|1"), date_state: "known", taken_on: TODAY,
          read_at: h.utc, try_state: "first", items_total: 4, items_wrong: 1, grading: "graded", lms_paper_no: "940000000201",
        },
      },
      {
        request_id: "2", action_type: "read_answer",
        parameters: {
          this: ref("attempt_item", "lms:919900000001|1"), student: ref("student", PUPILS.mira.key), sitting: ref("sitting", "lms:919900000001"),
          item: ref("item", itemKey(17)), section: ref("book_unit", "ZZ01|12|1"), number: 1, label: "1", result: "wrong",
          try_state: "first", help: "alone", grading: "graded", opened_on: TODAY,
        },
      },
    ],
  }, h.utc);

  const v = await h.view("clinic", { student: PUPILS.mira.key, day: TODAY }, {});
  const chosenSources = (v.press?.["sources"] as string[] | undefined) ?? [];
  expect(chosenSources).not.toContain("lms:919900000001");

  const p1Ans = await h.press({
    do: "choose_clinic", tap: "atk-cl-k1", decided: DECIDED, student: PUPILS.mira.key, kind: "wrong_items",
    occasion: "book_or_lesson", title: "Wrong tray", sources: [SITTINGS.mira_mid], items: [itemKey(5)], types: [], dropped: [], on: TODAY,
  });
  expect(p1Ans).toMatchObject({ is: "kept" });
  const p1 = paperKey("atk-cl-k1");
  const crossReplace = await h.press({
    do: "choose_clinic", tap: "atk-cl-k2", decided: { ...DECIDED, supersedes: "d-atk-cl-k1", correction: "changed_mind" },
    student: PUPILS.mira.key, kind: "similar_items", occasion: "book_or_lesson", title: "Mixed tray",
    sources: [SITTINGS.mira_mid], items: [itemKey(11)], types: [], dropped: [], on: TODAY, replaces: p1,
  }, [`paper:${p1}`]);
  expect(crossReplace).toMatchObject({ is: "refused" });
});

test("2. R31 / R36: clinic_hardest excludes difficulty 4 items, and items already given in an earlier cache-first clinic in our store must NOT be proposed again (avoiding met_before)", async () => {
  const h = await openHouse();
  expect(await h.press({ do: "set_exception", tap: "atk-cl-exc-1", student: PUPILS.mira.key, about: "clinic_hardest", text: "최고 난도 제외" })).toMatchObject({ is: "kept" });

  // Earlier today, Mira already got a cache-first clinic (0 LMS writes!) containing itemKey(14).
  // Because it was from cache, edu-ops LMS does NOT know Mira met itemKey(14), so item_bank.find returns met: "no" for it!
  expect(await h.press({
    do: "choose_clinic", tap: "atk-cl-prev-cache", decided: DECIDED, student: PUPILS.mira.key, kind: "similar_items",
    occasion: "weak_concept", title: "Earlier cache clinic", sources: [], items: [itemKey(14)], types: [], dropped: [], on: TODAY,
  })).toMatchObject({ is: "kept" });

  // SITTINGS.mira_mid has itemKey(5) whose type is ITEM_TYPES[1] = "900000003002".
  h.instead = (argv) => {
    if (argv[0] === "item-bank" && argv[1] === "find") {
      return findEnvelope([
        { key: itemKey(20), label: "Hard 4", type: "900000003002", difficulty: "4", form: "obj", met: "no" },
        { key: itemKey(14), label: "Already in store clinic", type: "900000003002", difficulty: "2", form: "obj", met: "no" },
        { key: itemKey(17), label: "Fresh easy item", type: "900000003002", difficulty: "2", form: "obj", met: "no" },
      ]);
    }
    return null;
  };

  const v = await h.view("clinic", { student: PUPILS.mira.key, day: TODAY }, { tray: "similar_items", sources: [SITTINGS.mira_mid] });
  const chooser = v.content as unknown as ClinicChooserContent;
  expect(chooser.search_state).toBe("ok");
  expect(chooser.without_hardest).toBe(true);
  expect(chooser.kept_items).not.toContain(itemKey(20));
  // Item already given to Mira in our store (itemKey(14)) MUST be excluded so pressing "Take these" does not fail with `met_before`!
  expect(chooser.kept_items).not.toContain(itemKey(14));
  expect(chooser.kept_items).toContain(itemKey(17));
});

test("3. R31 / contract R63: cache-first items not yet in store are recorded in same batch with 0 LMS writes, while unshown/forged items are refused (items_unknown)", async () => {
  const h = await openHouse();
  const brandNewItem = "900000099901";
  const brandNewType = "900000003002";

  expect(h.store.m.get("item", brandNewItem)).toBeNull();

  h.instead = (argv) => {
    if (argv[0] === "item-bank" && argv[1] === "find") {
      return findEnvelope([
        { key: brandNewItem, label: "Cached 999", type: brandNewType, difficulty: "2", form: "obj", met: "no" },
      ]);
    }
    return null;
  };

  const v = await h.view("clinic", { student: PUPILS.mira.key, day: TODAY }, { tray: "similar_items", sources: [SITTINGS.mira_mid] });
  expect((v.content as unknown as ClinicChooserContent).kept_items).toContain(brandNewItem);

  const aOk = await h.press({
    do: "choose_clinic", tap: "atk-cl-r63-ok", decided: DECIDED, student: PUPILS.mira.key, kind: "similar_items",
    occasion: "book_or_lesson", title: "Cache first", sources: [SITTINGS.mira_mid], items: [brandNewItem], types: [], dropped: [], on: TODAY,
  });
  expect(aOk).toMatchObject({ is: "kept" });
  expect(h.store.m.get("item", brandNewItem)).not.toBeNull();
  expect(h.ran("clinic save")).toBe(0);

  expect(await h.press({
    do: "choose_clinic", tap: "atk-cl-r63-bad", decided: DECIDED, student: PUPILS.mira.key, kind: "similar_items",
    occasion: "book_or_lesson", title: "Forged item", sources: [SITTINGS.mira_new], items: ["900000088888"], types: [], dropped: [], on: TODAY,
  })).toMatchObject({ is: "refused", code: "items_unknown" });
});

test("4. R32 / R36 / contract R35, R11: LMS clinic refuses already_persisted without sameChange (earlier_clinic_found), and uncertain blocks next day after midnight (slot_taken)", async () => {
  const h = await openHouse();
  expect(await h.press({
    do: "choose_clinic", tap: "atk-cl-lms1", decided: DECIDED, student: PUPILS.mira.key, kind: "similar_items",
    occasion: "book_or_lesson", title: "LMS clinic 1", sources: [SITTINGS.mira_mid], items: [], types: ["900000003002"], per_type: 1, dropped: [], on: TODAY,
  })).toMatchObject({ is: "kept" });
  const p1 = paperKey("atk-cl-lms1");

  h.world.attempts.push({
    command: "clinic save", plan: "1".repeat(64), subject: PUPILS.mira.lms, day: TODAY, took: "all", settled: false,
    fields: ["910000000005"], looks: 0, told: {}, known: "not_said", change: "other-change",
  });
  const v1 = await h.view("clinic", { student: PUPILS.mira.key, day: TODAY, paper: p1 }, { make: { by: "similar", testing: "910000000005", mode: "multiply", count: 1 } });
  expect(await h.send(v1, "atk-cl-mk1")).toMatchObject({ is: "kept" });
  await h.live(60, () => h.effect("atk-cl-mk1").state === "refused");
  expect(h.effect("atk-cl-mk1").reason).toBe("earlier_clinic_found");
  expect(h.store.m.get("paper", p1)?.props["state"]).toBe("chosen");
  expect(h.store.m.get("paper", p1)?.props["clinic_attempt"]).toBeUndefined();

  h.world.attempts.length = 0;
  h.now = Date.parse("2027-01-11T14:55:00Z");
  const v2 = await h.view("clinic", { student: PUPILS.mira.key, day: TODAY, paper: p1 }, { make: { by: "similar", testing: "910000000005", mode: "multiply", count: 1 } });
  expect(await h.send(v2, "atk-cl-mk2")).toMatchObject({ is: "kept" });
  h.mode = "clinic save=die";
  await h.live(30, () => h.effect("atk-cl-mk2").state === "uncertain");
  h.mode = "ok";

  h.now = Date.parse("2027-01-11T15:05:00Z");
  const vNext = await h.view("clinic", { student: PUPILS.mira.key, day: "2027-01-12", paper: p1 }, { make: { by: "similar", testing: "910000000005", mode: "multiply", count: 1 } });
  expect(await h.send(vNext, "atk-cl-mk3")).toMatchObject({ is: "question", code: "slot_taken" });
});

test("5. R32 / R90 / contract R60: after LMS making, service auto-fills items, take_out removes before print, and take_out is refused (printed_already) once print is open", async () => {
  const h = await openHouse();
  expect(await h.press({
    do: "choose_clinic", tap: "atk-cl-to1", decided: DECIDED, student: PUPILS.mira.key, kind: "similar_items",
    occasion: "book_or_lesson", title: "Take out test", sources: [SITTINGS.mira_mid], items: [], types: ["900000003002"], per_type: 3, dropped: [], on: TODAY,
  })).toMatchObject({ is: "kept" });
  const p1 = paperKey("atk-cl-to1");
  const vMake = await h.view("clinic", { student: PUPILS.mira.key, day: TODAY, paper: p1 }, { make: { by: "similar", testing: "910000000005", mode: "multiply", count: 1 } });
  expect(await h.send(vMake, "atk-cl-to-mk")).toMatchObject({ is: "kept" });
  await h.live(60, () => h.effect("atk-cl-to-mk").state === "confirmed");
  expect(h.store.m.get("paper", p1)?.props["state"]).toBe("on_lms");

  // Wait for service's ClinicItems to auto-fill items via `pdf.clinic_items` (R32).
  await h.until("clinic items auto-filled", () => ((h.store.m.get("paper", p1)?.props["items"] as unknown[]) ?? []).length > 0);
  const filled = ((h.store.m.get("paper", p1)?.props["items"] as { native_key: string }[]) ?? []).map((x) => x.native_key);
  expect(filled.length).toBeGreaterThanOrEqual(2);

  // Take 1 item out BEFORE print -> succeeds.
  expect(await h.press({ do: "take_out", tap: "atk-cl-to-ok", paper: p1, items: filled, dropped: [filled[0]!] }, [`paper:${p1}`])).toMatchObject({ is: "kept" });
  expect((h.store.m.get("paper", p1)?.props["items"] as unknown[]).length).toBe(filled.length - 1);

  // Queue a print -> while print is open (queued), take_out MUST be refused (`printed_already`)!
  const pv = await h.view("print", { subject: PUPILS.mira.key, student: PUPILS.mira.key, day: TODAY, thing: p1, papers: [p1] }, { printer: "bench" });
  expect(await h.send(pv, "atk-cl-to-pr")).toMatchObject({ is: "kept" });
  expect(await h.press({ do: "take_out", tap: "atk-cl-to-late", paper: p1, items: filled, dropped: [filled[0]!, filled[1]!] }, [`paper:${p1}`])).toMatchObject({ is: "refused", code: "printed_already" });
});

test("6. R34: unknown days, sittings without items, or unknown first class day must NEVER be told as 'Not met up to yesterday'", async () => {
  const h = await openHouse();
  const askWith = async (attempts: Record<string, unknown>): Promise<ClinicChooserContent> => {
    h.instead = (argv) => {
      if (argv[0] === "item-bank" && argv[1] === "find") {
        return findEnvelope(
          [{ key: itemKey(14), label: "Item 14", type: "900000003002", difficulty: "2", form: "obj", met: "not known" }],
          { nothing: false, types: [], attempts },
        );
      }
      return null;
    };
    h.service.jobs.changed({ subject: PUPILS.mira.key });
    const v = await h.view("clinic", { student: PUPILS.mira.key, day: TODAY }, { tray: "similar_items", sources: [SITTINGS.mira_mid] });
    return v.content as unknown as ClinicChooserContent;
  };

  const onlyToday = await askWith({ daysNotRead: [{ from: TODAY, to: TODAY }], sittingsWithoutItems: 0, command: "edu-ops assessments --fill" });
  expect(onlyToday.met_word).toEqual({ word: "not_met_yesterday" });

  const multiDays = await askWith({ daysNotRead: [{ from: "2027-01-09", to: TODAY }], sittingsWithoutItems: 0, command: "edu-ops assessments --fill" });
  expect(multiDays.met_word).toEqual({ word: "not_known_days", n: 3 });

  const missingItems = await askWith({ daysNotRead: [{ from: TODAY, to: TODAY }], sittingsWithoutItems: 1, command: "edu-ops assessments --fill" });
  expect(missingItems.met_word).toEqual({ word: "not_known_tests", n: 1 });

  const noFirstDay = await askWith({ daysNotRead: "not known", sittingsWithoutItems: 0, command: "edu-ops assessments --fill" });
  expect(noFirstDay.met_word).toEqual({ word: "not_known_yet" });
});

test("7. R7 / contract R42, R23: correcting a chosen similar_items clinic waives the old paper in same batch instead of refusing met_before against itself", async () => {
  const h = await openHouse();
  expect(await h.press({
    do: "choose_clinic", tap: "atk-cl-cor1", decided: DECIDED, student: PUPILS.mira.key, kind: "similar_items",
    occasion: "book_or_lesson", title: "Clinic v1", sources: [SITTINGS.mira_mid], items: [itemKey(11), itemKey(12), itemKey(13)], types: [], dropped: [], on: TODAY,
  })).toMatchObject({ is: "kept" });
  const p1 = paperKey("atk-cl-cor1");
  const p1Rev = h.revision(`paper:${p1}`);

  // Correct P1 from 3 items to 2 items while still `chosen` (the exact case named in contract R42!) -> MUST succeed and waive P1!
  expect(await h.press({
    do: "choose_clinic", tap: "atk-cl-cor2", decided: { ...DECIDED, supersedes: "d-atk-cl-cor1", correction: "typo" },
    student: PUPILS.mira.key, kind: "similar_items", occasion: "book_or_lesson", title: "Clinic v2",
    sources: [SITTINGS.mira_mid], items: [itemKey(11), itemKey(12)], types: [], dropped: [itemKey(13)], on: TODAY, replaces: p1,
  }, [`paper:${p1}`])).toMatchObject({ is: "kept" });
  const p2 = paperKey("atk-cl-cor2");
  expect(h.store.m.get("paper", p1)?.props["state"]).toBe("waived");
  expect(h.store.m.get("paper", p2)?.props["state"]).toBe("chosen");

  expect(await h.press({
    do: "choose_clinic", tap: "atk-cl-cor3", decided: { ...DECIDED, supersedes: "d-atk-cl-cor1", correction: "new_fact" },
    student: PUPILS.mira.key, kind: "similar_items", occasion: "book_or_lesson", title: "Stale v3",
    sources: [SITTINGS.mira_mid], items: [itemKey(11)], types: [], dropped: [], on: TODAY, replaces: p1,
    saw: { [`paper:${p1}`]: p1Rev },
  })).toMatchObject({ is: "question", code: "changed_since" });
});

test("8. R36 / R8 / contract R35, R50: confirming uncertain clinic requires number (number_missing) or no_number; after no_number, clinic screen must NOT offer active Print", async () => {
  const h = await openHouse();
  expect(await h.press({
    do: "choose_clinic", tap: "atk-cl-hw1", decided: DECIDED, student: PUPILS.mira.key, kind: "similar_items",
    occasion: "book_or_lesson", title: "Uncertain LMS clinic", sources: [SITTINGS.mira_mid], items: [], types: ["900000003002"], per_type: 1, dropped: [], on: TODAY,
  })).toMatchObject({ is: "kept" });
  const p1 = paperKey("atk-cl-hw1");

  const v1 = await h.view("clinic", { student: PUPILS.mira.key, day: TODAY, paper: p1 }, { make: { by: "similar", testing: "910000000005", mode: "multiply", count: 1 } });
  expect(await h.send(v1, "atk-cl-hw-mk")).toMatchObject({ is: "kept" });
  h.mode = "clinic save=unverified";
  await h.live(30, () => h.effect("atk-cl-hw-mk").state === "uncertain");
  h.mode = "ok";
  await h.live(700, () => h.effect("atk-cl-hw-mk").askHim);
  expect(h.effect("atk-cl-hw-mk").askHim).toBe(true);

  expect(await h.press({ do: "his_word", tap: "atk-cl-hw-no", effect: effectKey("atk-cl-hw-mk"), happened: true })).toMatchObject({ is: "refused", code: "number_missing" });

  expect(await h.press({ do: "his_word", tap: "atk-cl-hw-nonum", effect: effectKey("atk-cl-hw-mk"), happened: true, no_number: true })).toMatchObject({ is: "kept" });
  expect(h.effect("atk-cl-hw-mk").state).toBe("confirmed");

  const vAgain = await h.view("clinic", { student: PUPILS.mira.key, day: TODAY, paper: p1 }, { make: { by: "similar", testing: "910000000005", mode: "multiply", count: 1 } });
  expect(vAgain.view.presses[0]?.off).toBeTruthy();

  const pv = await h.view("print", { subject: PUPILS.mira.key, student: PUPILS.mira.key, day: TODAY, thing: p1, papers: [p1] }, { printer: "bench" });
  expect(pv.code ?? pv.view.presses[0]?.off).toBe("paper_has_no_number");

  // R35: "of a clinic he may also say that it is there and shows no number (`no_number`), and then we cannot print it."
  // The clinic screen model MUST disable Print when neither items nor LMS number exists!
  const desk = new Desk(httpTransport(h), madeUpDevice(), () => {}, () => h.now);
  await desk.open();
  const job = await desk.openJob("clinic", PUPILS.mira.key, { student: PUPILS.mira.key, day: TODAY, paper: p1 });
  expect(job).not.toBeNull();
  const m = clinicModel(job!);
  expect(m?.is).toBe("focused");
  if (m?.is === "focused" && m.paper.is === "made") {
    expect(m.paper.printKey.off).toBeTruthy();
  }
});

test("9. R30 / R36 / R89 / contract R47: empty clinic is refused (clinic_empty), pupil with no sittings opens weak-concept search cleanly, and clinic Desk opens cleanly", async () => {
  const h = await openHouse();
  expect(await h.press({
    do: "choose_clinic", tap: "atk-cl-empty", decided: DECIDED, student: PUPILS.mira.key, kind: "similar_items",
    occasion: "weak_concept", title: "Empty", sources: [], items: [], types: [], dropped: [], on: TODAY,
  })).toMatchObject({ is: "refused", code: "clinic_empty" });

  const vSpica = await h.view("clinic", { student: PUPILS.spica.key, day: TODAY }, { weak_concept: true });
  expect(vSpica.code).toBeUndefined();
  expect(vSpica.view.pages.length).toBeGreaterThanOrEqual(1);

  const desk = new Desk(httpTransport(h), madeUpDevice(), () => {}, () => h.now);
  await desk.open();
  const job = await desk.openJob("clinic", PUPILS.mira.key, { student: PUPILS.mira.key, day: TODAY });
  expect(job?.shown).not.toBeNull();
});

test("10. R31 / R90 / contract R22, R60, R67: rapid double press blocks duplicate chosen clinic (clinic_chosen_already), Korean title enforces bound, and 3-clinic sheet splits marks by first_no", async () => {
  const h = await openHouse();
  const firstPress = {
    do: "choose_clinic" as const, tap: "atk-cl-dbl1", decided: DECIDED, student: PUPILS.mira.key, kind: "similar_items" as const,
    occasion: "book_or_lesson" as const, title: "Rapid 1", sources: [SITTINGS.mira_mid], items: [itemKey(11)], types: [], dropped: [], on: TODAY,
  };
  expect(await h.press(firstPress)).toMatchObject({ is: "kept", again: false });
  expect(await h.press(firstPress)).toMatchObject({ is: "kept", again: true });
  expect(await h.press({ ...firstPress, tap: "atk-cl-dbl2", items: [itemKey(12)], title: "Rapid 2" })).toMatchObject({ is: "refused", code: "clinic_chosen_already" });

  expect(() => pressSchema.parse({ ...firstPress, tap: "atk-cl-ko-long", at: h.utc, device: "pc", saw: {}, title: "가".repeat(121) })).toThrow();
  expect(await h.press({ ...firstPress, tap: "atk-cl-ko-ok", sources: [SITTINGS.mira_new], items: [itemKey(14)], title: "가".repeat(120) })).toMatchObject({ is: "kept" });

  expect(await h.press({
    do: "choose_clinic", tap: "atk-cl-q90a", decided: DECIDED, student: PUPILS.altair.key, kind: "retest",
    occasion: "retest_ahead", title: "Sheet A", sources: [SITTINGS.altair], items: [1, 2, 3, 4, 5].map(itemKey), types: [], dropped: [], on: TODAY,
  })).toMatchObject({ is: "kept" });
  expect(await h.press({
    do: "choose_clinic", tap: "atk-cl-q90b", decided: DECIDED, student: PUPILS.altair.key, kind: "similar_items",
    occasion: "weak_concept", title: "Sheet B", sources: [], items: [6, 7, 8, 9].map(itemKey), types: [], dropped: [], on: TODAY,
  })).toMatchObject({ is: "kept" });
  expect(await h.press({
    do: "choose_clinic", tap: "atk-cl-q90c", decided: DECIDED, student: PUPILS.altair.key, kind: "retest",
    occasion: "weak_concept", title: "Sheet C", sources: [], items: [10, 11, 12, 13, 14, 15].map(itemKey), types: [], dropped: [], on: TODAY,
  })).toMatchObject({ is: "kept" });
  const pA = paperKey("atk-cl-q90a"), kB = paperKey("atk-cl-q90b"), kC = paperKey("atk-cl-q90c");

  expect(await h.press({ do: "take_out", tap: "atk-cl-q90-out", paper: pA, items: [1, 2, 3, 4, 5].map(itemKey), dropped: [itemKey(5)] }, [`paper:${pA}`])).toMatchObject({ is: "kept" });

  const pv = await h.view("print", { subject: PUPILS.altair.key, student: PUPILS.altair.key, day: TODAY, thing: pA, papers: [pA, kB, kC] }, { printer: "bench" });
  expect(await h.send(pv, "atk-cl-q90-pr")).toMatchObject({ is: "kept" });
  await h.live(60, () => h.effect("atk-cl-q90-pr").state === "confirmed");

  expect([h.store.m.get("paper", pA)?.props["first_no"], h.store.m.get("paper", kB)?.props["first_no"], h.store.m.get("paper", kC)?.props["first_no"]]).toEqual([1, 5, 9]);

  expect(await h.press({
    do: "mark_paper", tap: "atk-cl-q90-mk", papers: [pA, kB, kC], on: TODAY, items_total: 14,
    wrong: [{ number: 9, item: itemKey(10), blank: false }],
  }, [`paper:${pA}`, `paper:${kB}`, `paper:${kC}`])).toMatchObject({ is: "kept" });
  const sittingsC = h.store.m.fn("sql_sittings_of_paper", { paper: kC, student: PUPILS.altair.key }) as { key: string }[];
  expect(sittingsC).toHaveLength(1);
  const ansC = h.store.m.fn("sql_answers_of_sitting", { sitting: sittingsC[0]!.key }) as { number: number; item: string; result: string }[];
  expect(ansC).toEqual([expect.objectContaining({ number: 1, item: itemKey(10), result: "wrong" })]);
});

test("11. Correcting a similar clinic shows its own items again, and an item of another clinic of ours stays met", async () => {
  const h = await openHouse();
  const choose = (tap: string, over: Record<string, unknown>) => ({
    do: "choose_clinic", tap, decided: DECIDED, student: PUPILS.mira.key, kind: "similar_items", occasion: "book_or_lesson", title: tap,
    sources: [SITTINGS.mira_mid], items: [itemKey(17)], types: [], dropped: [], on: TODAY, ...over,
  });
  expect(await h.press(choose("atk-cl-own1", {}))).toMatchObject({ is: "kept" });
  expect(await h.press(choose("atk-cl-oth1", { occasion: "weak_concept", sources: [], items: [itemKey(14)] }))).toMatchObject({ is: "kept" });
  const p1 = paperKey("atk-cl-own1");
  h.instead = (argv) => (argv[0] === "item-bank" && argv[1] === "find" ? findEnvelope([14, 17].map((n) => ({ key: itemKey(n), label: String(n), type: "900000003002", difficulty: "2", form: "obj", met: "no" }))) : null);
  const v = await h.view("clinic", { student: PUPILS.mira.key, day: TODAY }, { tray: "similar_items", sources: [SITTINGS.mira_mid], replacing: p1, per_type: 5 });
  expect((v.content as unknown as ClinicChooserContent).kept_items).toEqual([itemKey(17)]);
  const again = { ...DECIDED, supersedes: "d-atk-cl-own1", correction: "typo" };
  expect(await h.press(choose("atk-cl-own2", { decided: again, items: [itemKey(17), itemKey(14)], replaces: p1 }), [`paper:${p1}`])).toMatchObject({ is: "refused", code: "met_before" });
  expect(await h.press(choose("atk-cl-own3", { decided: again, replaces: p1 }), [`paper:${p1}`])).toMatchObject({ is: "kept" });
});
