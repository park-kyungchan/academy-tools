/** Targeted regression tests for daily_record look without plan, alimtalk abandon scoping, cism null planSha256, and R54 week size. */
import { expect, test } from "bun:test";
import { PUPILS, TEACHER, TODAY } from "../invented/class.ts";
import { bytesOf, draftOf } from "../job/drawn.ts";
import type { Draft, Sending } from "../job/kind.ts";
import { effectOf, jobOf } from "../job/registry.ts";
import { recordKey } from "../keys.ts";
import { BOUNDS } from "../messages/api.ts";
import { judge, type Outcome } from "../ops/table.ts";

const SHA_A = "a".repeat(64), SHA_B = "b".repeat(64), SHA_C = "c".repeat(64), SHA_D = "d".repeat(64);
const SHA_1 = "1".repeat(64), SHA_2 = "2".repeat(64), SHA_3 = "3".repeat(64);

const sending = (over: Partial<Sending<never>>): Sending<never> => ({
  subject: PUPILS.vega.key, thing: "", day: TODAY, recipient: "", content: {} as never, base: "",
  lms: PUPILS.vega.lms, dir: "/d", plan: "/p", approve: SHA_A, settings: {}, graded: () => true, ...over,
});

const liveRow = (fields: Record<string, string>): Outcome => ({
  is: "ok",
  data: {
    records: [{
      lessonDate: TODAY,
      recordStatus: "observed",
      fields: Object.entries(fields).map(([field, value]) => ({ field, value })),
    }],
  },
});

test("R35 R36 daily_record looked without plan.json checks emptied fields with holds and omits daily test code", () => {
  const x = effectOf("daily_record", "daily_record");
  const content = {
    progress: "Prime factors, step 2",
    homework: "",
    lessonMemo: "",
    attendance: "Y",
  };
  const e = sending({ content: content as never });

  // Untouched row still holds old memo: must not confirm as there.
  expect(x.looked([liveRow({ progress: content.progress, attendance: "Y", lessonMemo: "old memo" })], e)).toMatchObject({ is: "as_before" });

  // Omitted dailyTestAssessment leaves whatever stands on the LMS; empty memo must match.
  expect(x.looked([liveRow({ progress: content.progress, attendance: "Y", dailyTestAssessment: "8" })], e)).toEqual({
    is: "there",
    trace: { fields: ["progress", "attendance"] },
  });

  // All-empty content is never confirmed as there.
  const empty = { progress: "", homework: "", lessonMemo: "" };
  expect(x.looked([liveRow({ progress: "Prime factors, step 2" })], sending({ content: empty as never }))).toMatchObject({ is: "as_before" });
});

test("R38 alimtalk tell abandons every uncertain attempt of the same pupil and day with a digest, never another pupil", () => {
  const x = effectOf("alimtalk", "alimtalk");
  const ok = (attempts: readonly Record<string, unknown>[]): Outcome[] => [{ is: "ok", data: { status: "reconciled", uncertainCount: attempts.length, attempts } }];
  const attempt = (over: Record<string, unknown>) => ({
    attemptId: "attempt-invented-01",
    kind: "alimtalk",
    state: "uncertain",
    day: TODAY,
    studentKeys: [PUPILS.vega.lms],
    planSha256: SHA_A,
    abandonSha256: SHA_1,
    ...over,
  });

  const ours = attempt({ attemptId: "attempt-invented-01", planSha256: SHA_A, abandonSha256: SHA_1 });
  const otherPlanSamePupil = attempt({ attemptId: "attempt-invented-02", planSha256: SHA_B, abandonSha256: SHA_2 });
  const otherPupil = attempt({ attemptId: "attempt-invented-03", studentKeys: [PUPILS.rigel.lms], planSha256: SHA_C, abandonSha256: SHA_3 });
  const otherDaySamePupil = attempt({ attemptId: "attempt-invented-04", day: "2027-01-10", planSha256: SHA_D, abandonSha256: SHA_3 });
  const all = ok([ours, otherPlanSamePupil, otherPupil, otherDaySamePupil]);

  // Both attempts of the same pupil and day are abandoned, whoever made them.
  expect(x.tell!(all, false, sending({ approve: SHA_A }))).toEqual([
    { op: "alimtalk.abandon", input: { day: TODAY, attempt: "attempt-invented-01", approve: SHA_1 } },
    { op: "alimtalk.abandon", input: { day: TODAY, attempt: "attempt-invented-02", approve: SHA_2 } },
  ]);

  // After a restore with lost journal (approve === ""), still abandons same pupil and day and never another pupil.
  expect(x.tell!(all, false, sending({ approve: "" }))).toEqual([
    { op: "alimtalk.abandon", input: { day: TODAY, attempt: "attempt-invented-01", approve: SHA_1 } },
    { op: "alimtalk.abandon", input: { day: TODAY, attempt: "attempt-invented-02", approve: SHA_2 } },
  ]);

  // Missing abandonSha256 on same pupil (including when approve is "") returns null to retry later.
  const noDigestSamePupil = attempt({ attemptId: "attempt-invented-05", planSha256: SHA_B });
  delete (noDigestSamePupil as { abandonSha256?: string }).abandonSha256;
  expect(x.tell!(ok([ours, noDigestSamePupil]), false, sending({ approve: SHA_A }))).toBeNull();
  expect(x.tell!(ok([noDigestSamePupil]), false, sending({ approve: "" }))).toBeNull();

  // Missing abandonSha256 on another pupil does not block abandoning ours.
  const noDigestOtherPupil = attempt({ attemptId: "attempt-invented-06", studentKeys: [PUPILS.rigel.lms], planSha256: SHA_C });
  delete (noDigestOtherPupil as { abandonSha256?: string }).abandonSha256;
  expect(x.tell!(ok([ours, noDigestOtherPupil]), false, sending({ approve: SHA_A }))).toEqual([
    { op: "alimtalk.abandon", input: { day: TODAY, attempt: "attempt-invented-01", approve: SHA_1 } },
  ]);

  // Attempt that does not name its pupils is never touched and returns null to retry later.
  const missingPupils = attempt({ attemptId: "attempt-invented-07" });
  delete (missingPupils as { studentKeys?: string[] }).studentKeys;
  expect(x.tell!(ok([missingPupils]), false, sending({ approve: SHA_A }))).toBeNull();
  expect(x.tell!(ok([ours, attempt({ attemptId: "attempt-invented-08", studentKeys: [] })]), false, sending({ approve: SHA_A }))).toBeNull();
  expect(x.tell!(ok([ours, attempt({ attemptId: "attempt-invented-09", studentKeys: [""] })]), false, sending({ approve: SHA_A }))).toBeNull();

  // Unparseable answer retries later instead of reporting done.
  expect(x.tell!([{ is: "ok", data: {} }], false, sending({ approve: SHA_A }))).toBeNull();

  // When teacher confirmed it happened, nothing is abandoned, and it is not told while the ledger holds one open.
  expect(x.tell!(all, true, sending({ approve: SHA_A }))).toBeNull();
});

test("R14 cism.reconcile accepts planSha256 null for legacy dispatches and never takes them for ours", () => {
  const x = effectOf("cism", "cism");
  const fieldRef = "0".repeat(64);
  const reconcile = (dispatches: readonly Record<string, unknown>[]) => judge("cism.reconcile", {
    exit: 0,
    stderr: "",
    stdout: JSON.stringify({
      ok: true,
      status: "ok",
      command: "cism reconcile",
      data: {
        status: "reconciled",
        planSha256: SHA_A,
        uncertainCount: dispatches.filter((d) => d["status"] === "uncertain").length,
        dispatches,
      },
    }),
  });

  const legacyPersisted = { fieldRef, fieldName: "i_1", planSha256: null, status: "persisted", dispatchFile: "0123456789abcdef0123.dispatch.json" };
  const legacyUncertain = { fieldRef, fieldName: "i_1", planSha256: null, status: "uncertain", dispatchFile: "0123456789abcdef0124.dispatch.json", abandonSha256: SHA_1 };
  const oursPersisted = { fieldRef, fieldName: "i_1", planSha256: SHA_A, status: "persisted", dispatchFile: "abcdef0123456789abcd.dispatch.json" };
  const oursUncertain = { fieldRef, fieldName: "i_1", planSha256: SHA_A, status: "uncertain", dispatchFile: "abcdef0123456789abce.dispatch.json", abandonSha256: SHA_2 };
  const e = sending({ content: { changes: [{ field: "i_1", before: "", after: "On plan", evidence: [recordKey(PUPILS.vega.key, TODAY)] }] } as never });

  // ops/table.ts parses legacy dispatch with planSha256: null and cism.looked still confirms ours.
  const mixed = reconcile([legacyUncertain, oursPersisted]);
  expect(mixed.is).toBe("ok");
  expect(x.looked([mixed], e)).toEqual({ is: "there", trace: { fields: 1 } });

  // A legacy dispatch without planSha256 is never taken for ours.
  const onlyLegacyPersisted = reconcile([legacyPersisted]);
  expect(onlyLegacyPersisted.is).toBe("ok");
  expect(x.looked([onlyLegacyPersisted], e)).toEqual({ is: "not_there" });

  const onlyLegacyUncertain = reconcile([legacyUncertain]);
  expect(onlyLegacyUncertain.is).toBe("ok");
  expect(x.looked([onlyLegacyUncertain], e)).toEqual({ is: "not_there" });

  // tell abandons only our uncertain dispatch and never the legacy one with planSha256: null.
  const mixedOpen = reconcile([legacyUncertain, oursUncertain]);
  expect(mixedOpen.is).toBe("ok");
  expect(x.tell!([mixedOpen], false, e)).toEqual([
    { op: "cism.abandon", input: { plan: "/p/plan.json", attempt: oursUncertain.dispatchFile, approve: SHA_2 } },
  ]);
});

test("R54 cism reads no sql_decisions_told and stays below the request bound on 40 records with 300 decisions", () => {
  const j = jobOf("cism")!;
  const input = { teacher: TEACHER, week: TODAY };

  // cism reads its week, the records of it and what the LMS shows, never sql_decisions_told.
  const reads = j.reads(input, "/d", { texts: {} }).map((r) => (r.from === "store" ? r.fn : r.name));
  expect(reads).toContain("week"); expect(reads).not.toContain("sql_decisions_told");

  // 20 fields of 1,800 UTF-8 bytes (600 Korean chars) on 40 distinct records.
  const fields = Array.from({ length: 20 }, (_, i) => {
    const day = `2027-01-${String(i + 1).padStart(2, "0")}`;
    return {
      field: String(i).padStart(64, "0"),
      before: "",
      proposal: "",
      text: "가".repeat(600),
      evidence: [recordKey(PUPILS.vega.key, day), recordKey(PUPILS.mira.key, day)],
    };
  });
  const week = { key: `${TEACHER}|${TODAY}`, revision: "r1", props: { state: "draft", fields } };
  expect(new Set(fields.flatMap((f) => f.evidence)).size).toBe(40);
  expect(j.facts.safeParse({ week }).success).toBe(true);

  // Even if 300 told rows were supplied, cism names no single decision and stays below BOUNDS.request.
  const told = Array.from({ length: 300 }, (_, i) => ({
    record: recordKey(PUPILS.vega.key, `2027-01-${String((i % 20) + 1).padStart(2, "0")}`),
    key: `d-tap-invented-${i}`,
    live: 1,
  }));
  const d = draftOf(j, input, { week, told }, { texts: {} }) as Draft<unknown>;
  expect(d.decisions).toEqual([]);
  expect(d.sittings).toEqual([]);
  expect(d.stops).toEqual([]);
  expect(bytesOf(d, []).request).toBeLessThanOrEqual(BOUNDS.request);
  expect((j.press(input, d as Draft<never>, { week }) as { decisions: string[] }).decisions).toEqual([]);
});
