import { describe, expect, test } from "bun:test";
import { CLOSED_DAY, NEXT_LESSON, PUPILS, TODAY } from "../../contract/invented/class.ts";
import { recordKey, storeRef, studentBookKey } from "../../contract/keys.ts";
import { House, memory } from "../../service/tests/house.ts";
import { compareRecords, emptyRecord } from "../compare.ts";
import { judgeRuleDigest } from "../judge.ts";
import { replayDayDecisions, type DayContext } from "../presses.ts";

const FROZEN_DIGEST = "15278130a50f02524cfbe4464d78574fb9dc02b01530c9c2c133479a9c17e5fb";

function makeOps() {
  return {
    others: () => Promise.resolve({}),
    ask: (c: { op: string; input: Record<string, unknown> }) => {
      if (c.op === "dailyrecord.get") {
        return Promise.resolve({ is: "ok" as const, data: { records: [{ lessonDate: String(c.input["day"] ?? TODAY), recordStatus: "observed", fields: [] }] } });
      }
      if (c.op === "dailyrecord.draft") {
        return Promise.resolve({ is: "ok" as const, data: { composed: { progress: [] }, suggestions: [] } });
      }
      if (c.op === "dailyrecord.check") {
        return Promise.resolve({ is: "ok" as const, data: { errors: 0, warnings: 0, violations: [] } });
      }
      return Promise.resolve({ is: "refused" as const, code: "unavailable" });
    },
  };
}

function makeCtx(h: Awaited<ReturnType<House["open"]>>): DayContext {
  return {
    url: h.service.url,
    socket: h.settings.socket,
    login: "teacher@tailnet.invalid",
    origin: h.settings.origin,
    day: TODAY,
    pupilMap: { [PUPILS.vega.lms]: PUPILS.vega.key, [PUPILS.rigel.lms]: PUPILS.rigel.key },
    teacher: "t-1",
    now: h.clock,
  };
}

function interceptSetHomework() {
  const sent: Record<string, unknown>[] = [];
  const origFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input).endsWith("/api/press") && typeof init?.body === "string") {
      const parsed = JSON.parse(init.body) as Record<string, unknown>;
      if (parsed["do"] === "set_homework") sent.push(parsed);
    }
    return origFetch(input, init);
  }) as typeof fetch;
  return { sent, restore: () => { globalThis.fetch = origFetch; } };
}

describe("F1j Rule 1: homework_text goes into homework_given as page's added sentence; only sentence is typed", () => {
  test("cross-list homework_text (second) attaches to homework_given (first), page writes text, due+part pressed, only sentence typed", async () => {
    const h = await new House((x) => memory(x.clock)).open({ ops: makeOps() });
    try {
      const spy = interceptSetHomework();
      try {
        const res = await replayDayDecisions(
          makeCtx(h),
          [
            {
              id: "d-hwg",
              day: TODAY,
              pupil: PUPILS.vega.lms,
              field: "homework",
              kind: "homework_given",
              value: { due_on: NEXT_LESSON, units: ["ZZ01|12|2"] },
              source: "memory",
              after_save: false,
              list: "first",
            },
            {
              id: "d-ht",
              day: TODAY,
              pupil: PUPILS.vega.lms,
              field: "homework",
              kind: "homework_text",
              value: "- Bring notebook",
              source: "from_record",
              after_save: false,
              list: "second",
            },
          ],
          { tapPrefix: "tap-f1j-r1a" },
        );

        expect(spy.sent.length).toBe(1);
        const sentText = String(spy.sent[0]!["text"] ?? "");
        const lines = sentText.split("\n");
        expect(lines[0]).toBe(`- ${NEXT_LESSON}까지`);
        expect(lines.length).toBe(3);
        expect(lines.at(-1)).toBe("- Bring notebook");
        expect(spy.sent[0]!["units"]).toEqual(["ZZ01|12|2"]);

        const byId = new Map(res.results.map((r) => [r.id, r]));
        expect(byId.get("d-hwg")).toMatchObject({ outcome: "kept", pressName: "set_homework" });
        expect(byId.get("d-ht")).toMatchObject({ outcome: "kept", pressName: "set_homework", typedField: "homework" });
        expect(res.typedFields.get(PUPILS.vega.lms)?.has("homework") ?? false).toBe(false);

        const cmp = compareRecords({
          days: [{
            day: TODAY,
            pupil: PUPILS.vega.lms,
            A: { ...emptyRecord(), homework: sentText },
            S: { ...emptyRecord(), homework: sentText },
            T: { ...emptyRecord(), homework: sentText },
            decisions: [
              { id: "d-hwg", day: TODAY, pupil: PUPILS.vega.lms, field: "homework", kind: "homework_given", value: `${lines[0]}\n${lines[1]}`, source: "memory", after_save: false },
              { id: "d-ht", day: TODAY, pupil: PUPILS.vega.lms, field: "homework", kind: "homework_text", value: "- Bring notebook", source: "from_record", after_save: false },
            ],
            results: res.results,
            typedFields: res.typedFields.get(PUPILS.vega.lms),
            askedDraft: true,
          }],
        });
        expect(cmp.decisions).toEqual({ matched: 2, total: 3, percent: 66.67 });
        expect(cmp.decisions_typed).toEqual({ matched: 1, total: 1, percent: 100 });
        expect(cmp.own_words).toEqual({ matched: 2, total: 2, percent: 100 });
        expect(cmp.from_record).toEqual({ matched: 0, total: 1, percent: 0 });
        expect(cmp.by_cause.no_press).toBe(1);
      } finally {
        spy.restore();
      }
    } finally {
      await h.close();
    }
  }, 20_000);

  test("several homework_text lines join in order; standalone homework_text stays no_press; refused homework_given refuses sentence too", async () => {
    const h = await new House((x) => memory(x.clock)).open({ ops: makeOps() });
    try {
      const spy = interceptSetHomework();
      try {
        const res = await replayDayDecisions(
          makeCtx(h),
          [
            { id: "d-hwg-2", day: TODAY, pupil: PUPILS.vega.lms, field: "homework", kind: "homework_given", value: { due_on: NEXT_LESSON, units: ["ZZ01|12|2"] }, source: "from_record", after_save: false, list: "second" },
            { id: "d-ht-1", day: TODAY, pupil: PUPILS.vega.lms, field: "homework", kind: "homework_text", value: "- Bring notebook", source: "memory", after_save: false, list: "first" },
            { id: "d-ht-2", day: TODAY, pupil: PUPILS.vega.lms, field: "homework", kind: "homework_text", value: "Sign here", source: "from_record", after_save: false, list: "second" },
            // Refused homework_given with sentence on rigel -> refused with closed day code, nothing sent for rigel.
            { id: "d-hwg-bad", day: TODAY, pupil: PUPILS.rigel.lms, field: "homework", kind: "homework_given", value: { due_on: CLOSED_DAY, units: ["ZZ01|12|2"] }, source: "memory", after_save: false, list: "first" },
            { id: "d-ht-bad", day: TODAY, pupil: PUPILS.rigel.lms, field: "homework", kind: "homework_text", value: "- Won't send", source: "memory", after_save: false, list: "first" },
          ],
          { tapPrefix: "tap-f1j-r1b" },
        );
        expect(spy.sent.length).toBe(1);
        const sentText = String(spy.sent[0]!["text"] ?? "");
        const lines = sentText.split("\n");
        expect(lines.slice(-2)).toEqual(["- Bring notebook", "- Sign here"]);

        const byId = new Map(res.results.map((r) => [r.id, r]));
        expect(byId.get("d-hwg-2")?.outcome).toBe("kept");
        expect(byId.get("d-ht-1")?.outcome).toBe("kept");
        expect(byId.get("d-ht-2")?.outcome).toBe("kept");
        expect(byId.get("d-hwg-bad")).toMatchObject({ outcome: "refused", code: "due_on_closed_day" });
        expect(byId.get("d-ht-bad")).toMatchObject({ outcome: "refused", code: "due_on_closed_day" });

        // Standalone homework_text without homework_given stays no_press.
        const alone = await replayDayDecisions(
          makeCtx(h),
          [{ id: "d-ht-alone", day: TODAY, pupil: PUPILS.rigel.lms, field: "homework", kind: "homework_text", value: "- Alone", source: "from_record", after_save: false }],
          { tapPrefix: "tap-f1j-r1c" },
        );
        expect(alone.results[0]).toMatchObject({ outcome: "no_press", code: "typed_text_not_a_press" });
      } finally {
        spy.restore();
      }
    } finally {
      await h.close();
    }
  }, 20_000);
});

describe("F1j Rule 2: homework_given with due_on and no units matches the page", () => {
  test("explicit empty units without sentence is refused with next_time.nothing_chosen; with sentence sends due line + sentence", async () => {
    const h = await new House((x) => memory(x.clock)).open({ ops: makeOps() });
    try {
      const spy = interceptSetHomework();
      try {
        const refused = await replayDayDecisions(
          makeCtx(h),
          [{ id: "d-empty", day: TODAY, pupil: PUPILS.vega.lms, field: "homework", kind: "homework_given", value: { due_on: NEXT_LESSON, units: [] }, source: "memory", after_save: false }],
          { tapPrefix: "tap-f1j-r2a" },
        );
        expect(refused.results[0]).toMatchObject({ outcome: "refused", code: "next_time.nothing_chosen" });
        expect(spy.sent.length).toBe(0);

        const sentRes = await replayDayDecisions(
          makeCtx(h),
          [
            { id: "d-due-only", day: TODAY, pupil: PUPILS.vega.lms, field: "homework", kind: "homework_given", value: { due_on: NEXT_LESSON, units: [] }, source: "memory", after_save: false },
            { id: "d-sent-only", day: TODAY, pupil: PUPILS.vega.lms, field: "homework", kind: "homework_text", value: "- Review notes", source: "memory", after_save: false },
          ],
          { tapPrefix: "tap-f1j-r2b" },
        );
        expect(spy.sent.length).toBe(1);
        expect(String(spy.sent[0]!["text"])).toBe(`- ${NEXT_LESSON}까지\n- Review notes`);
        expect(spy.sent[0]!["units"]).toEqual([]);
        expect(spy.sent[0]!["item_count_known"]).toBe(0);

        const cmp = compareRecords({
          days: [{
            day: TODAY,
            pupil: PUPILS.vega.lms,
            A: { ...emptyRecord(), homework: `- ${NEXT_LESSON}까지\n- Review notes` },
            S: { ...emptyRecord(), homework: `- ${NEXT_LESSON}까지\n- Review notes` },
            T: { ...emptyRecord(), homework: `- ${NEXT_LESSON}까지\n- Review notes` },
            decisions: [
              { id: "d-due-only", day: TODAY, pupil: PUPILS.vega.lms, field: "homework", kind: "homework_given", value: `- ${NEXT_LESSON}까지`, source: "memory", after_save: false },
              { id: "d-sent-only", day: TODAY, pupil: PUPILS.vega.lms, field: "homework", kind: "homework_text", value: "- Review notes", source: "memory", after_save: false },
            ],
            results: sentRes.results,
            typedFields: sentRes.typedFields.get(PUPILS.vega.lms),
            askedDraft: true,
          }],
        });
        expect(cmp.decisions).toEqual({ matched: 1, total: 2, percent: 50 });
        expect(cmp.decisions_typed).toEqual({ matched: 1, total: 1, percent: 100 });
      } finally {
        spy.restore();
      }
    } finally {
      await h.close();
    }
  }, 20_000);

  test("omitted units with no book/proposal: refused without sentence, sent with due line + sentence", async () => {
    const h = await new House((x) => memory(x.clock)).open({ ops: makeOps() });
    try {
      // Retire rigel's book so next_time has no proposal at all.
      const end = await h.behind.store.batch({
        request_id: "end-rigel-book-f1j",
        actions: [{
          request_id: "1",
          action_type: "end_book",
          parameters: { this: storeRef("student_book", studentBookKey(PUPILS.rigel.key, "ZZ01")), state: "finished", until_on: TODAY },
        }],
      });
      if (!end.ok) throw new Error(JSON.stringify(end));

      const spy = interceptSetHomework();
      try {
        const refused = await replayDayDecisions(
          makeCtx(h),
          [{ id: "d-no-prop", day: TODAY, pupil: PUPILS.rigel.lms, field: "homework", kind: "homework_given", value: { due_on: NEXT_LESSON }, source: "memory", after_save: false }],
          { tapPrefix: "tap-f1j-r2c" },
        );
        expect(refused.results[0]).toMatchObject({ outcome: "refused", code: "next_time.nothing_chosen" });
        expect(spy.sent.length).toBe(0);

        const ok = await replayDayDecisions(
          makeCtx(h),
          [
            { id: "d-no-prop-ok", day: TODAY, pupil: PUPILS.rigel.lms, field: "homework", kind: "homework_given", value: { due_on: NEXT_LESSON }, source: "memory", after_save: false },
            { id: "d-no-prop-txt", day: TODAY, pupil: PUPILS.rigel.lms, field: "homework", kind: "homework_text", value: "- Bring folder", source: "memory", after_save: false },
          ],
          { tapPrefix: "tap-f1j-r2d" },
        );
        expect(ok.results.map((r) => r.outcome)).toEqual(["kept", "kept"]);
        expect(spy.sent.length).toBe(1);
        expect(String(spy.sent[0]!["text"])).toBe(`- ${NEXT_LESSON}까지\n- Bring folder`);
        expect(spy.sent[0]!["units"]).toEqual([]);
      } finally {
        spy.restore();
      }
    } finally {
      await h.close();
    }
  }, 20_000);
});

describe("F1j Rule 3: progress_text beside pressed lines makes only its own line typed", () => {
  test("compareRecords keeps pressed progress line out of decisions_typed even if typedFields has progress", () => {
    const cmp = compareRecords({
      days: [{
        day: TODAY,
        pupil: PUPILS.vega.lms,
        A: { ...emptyRecord(), progress: "- Pressed ending line\n- Typed extra line" },
        S: { ...emptyRecord(), progress: "- Pressed ending line\n- Typed extra line" },
        T: { ...emptyRecord(), progress: "- Pressed ending line\n- Typed extra line" },
        decisions: [
          { id: "d-press", day: TODAY, pupil: PUPILS.vega.lms, field: "progress", kind: "line_ending", value: "- Pressed ending line", source: "memory", after_save: false },
          { id: "d-typed", day: TODAY, pupil: PUPILS.vega.lms, field: "progress", kind: "progress_text", value: "- Typed extra line", source: "from_record", after_save: false },
        ],
        results: [
          { id: "d-press", day: TODAY, pupil: PUPILS.vega.lms, field: "progress", kind: "line_ending", pressName: "write_record", jobId: "daily_record", unbuilt: false, outcome: "kept", source: "memory", after_save: false, list: "first", value: "- Pressed ending line" },
          { id: "d-typed", day: TODAY, pupil: PUPILS.vega.lms, field: "progress", kind: "progress_text", unbuilt: false, outcome: "no_press", code: "typed_text_not_a_press", source: "from_record", after_save: false, list: "second", value: "- Typed extra line" },
        ],
        typedFields: new Set(["progress"]),
        askedDraft: true,
      }],
    });
    expect(cmp.decisions).toEqual({ matched: 1, total: 2, percent: 50 });
    expect(cmp.decisions_typed).toEqual({ matched: 1, total: 1, percent: 100 });
    expect(cmp.own_words).toEqual({ matched: 1, total: 1, percent: 100 });
    expect(cmp.from_record).toEqual({ matched: 0, total: 1, percent: 0 });
    expect(cmp.by_cause.no_press).toBe(1);
  });

  test("replayDayDecisions: line_ending + progress_text keeps only progress_text typed", async () => {
    const h = await new House((x) => memory(x.clock)).open({ ops: makeOps() });
    try {
      await h.behind.store.batch({
        request_id: "seed-f1j-r3",
        actions: [{
          request_id: "1",
          action_type: "write_record",
          parameters: {
            this: storeRef("lesson_record", recordKey(PUPILS.vega.key, TODAY)),
            student: storeRef("student", PUPILS.vega.key),
            lesson_on: TODAY,
            attendance: "Y",
            progress: "- Orrery 1-1 DailyTest 90점",
            own_fields: ["progress"],
            version: 1,
            written_at: `${TODAY}T09:00:00Z`,
          },
        }],
      });

      const res = await replayDayDecisions(
        makeCtx(h),
        [
          { id: "d-hav", day: TODAY, pupil: PUPILS.vega.lms, field: "progress", kind: "line_ending", value: { ending: "havruta", count: 4 }, source: "memory", after_save: false },
          { id: "d-pt", day: TODAY, pupil: PUPILS.vega.lms, field: "progress", kind: "progress_text", value: "- Typed extra line", source: "from_record", after_save: false, list: "second" },
        ],
        { tapPrefix: "tap-f1j-r3" },
      );
      expect(res.typedFields.get(PUPILS.vega.lms)?.has("progress") ?? false).toBe(false);
      const cmp = compareRecords({
        days: [{
          day: TODAY,
          pupil: PUPILS.vega.lms,
          A: { ...emptyRecord(), progress: "- 하브루타 4문항 완료\n- Typed extra line" },
          S: { ...emptyRecord(), progress: "- 하브루타 4문항 완료\n- Typed extra line" },
          T: { ...emptyRecord(), progress: "- 하브루타 4문항 완료\n- Typed extra line" },
          decisions: [
            { id: "d-hav", day: TODAY, pupil: PUPILS.vega.lms, field: "progress", kind: "line_ending", value: "havruta 4", source: "memory", after_save: false },
            { id: "d-pt", day: TODAY, pupil: PUPILS.vega.lms, field: "progress", kind: "progress_text", value: "- Typed extra line", source: "from_record", after_save: false },
          ],
          results: res.results,
          typedFields: res.typedFields.get(PUPILS.vega.lms),
          askedDraft: true,
        }],
      });
      expect(cmp.decisions).toEqual({ matched: 1, total: 2, percent: 50 });
      expect(cmp.decisions_typed).toEqual({ matched: 1, total: 1, percent: 100 });
    } finally {
      await h.close();
    }
  }, 20_000);
});

describe("F1j Rule 4: first and second homework_given for same homework merge into ONE press", () => {
  test("first list values win, second adds what is missing, one set_homework press and one homework object; frozen digest unchanged", async () => {
    const h = await new House((x) => memory(x.clock)).open({ ops: makeOps() });
    try {
      const spy = interceptSetHomework();
      try {
        const res = await replayDayDecisions(
          makeCtx(h),
          [
            {
              id: "d-hw-1",
              day: TODAY,
              pupil: PUPILS.vega.lms,
              field: "homework",
              kind: "homework_given",
              value: { due_on: NEXT_LESSON },
              source: "memory",
              after_save: false,
              list: "first",
            },
            {
              id: "d-hw-2",
              day: TODAY,
              pupil: PUPILS.vega.lms,
              field: "homework",
              kind: "homework_given",
              value: { due_on: "2027-01-20", units: ["ZZ01|12|2"], how: { "ZZ01|12|2": ["solve", "correct"] } },
              source: "from_record",
              after_save: false,
              list: "second",
            },
          ],
          { tapPrefix: "tap-f1j-r4" },
        );
        expect(spy.sent.length).toBe(1);
        expect(spy.sent[0]!["due_on"]).toBe(NEXT_LESSON);
        expect(spy.sent[0]!["units"]).toEqual(["ZZ01|12|2"]);
        const text = String(spy.sent[0]!["text"] ?? "");
        expect(text).toContain(`- ${NEXT_LESSON}까지`);
        expect(text).toContain("오답");

        const byId = new Map(res.results.map((r) => [r.id, r]));
        expect(byId.get("d-hw-1")).toMatchObject({ outcome: "kept", pressName: "set_homework" });
        expect(byId.get("d-hw-2")).toMatchObject({ outcome: "kept", pressName: "set_homework" });
        const hwKeys1 = Object.keys(byId.get("d-hw-1")?.revisions ?? {}).filter((k) => k.startsWith("homework:"));
        const hwKeys2 = Object.keys(byId.get("d-hw-2")?.revisions ?? {}).filter((k) => k.startsWith("homework:"));
        expect(hwKeys1.length).toBe(1);
        expect(hwKeys2).toEqual(hwKeys1);
        const dayTold = (await h.behind.store.fn("sql_day_told", { student: PUPILS.vega.key, day: TODAY })) as { what?: string }[];
        expect(dayTold.filter((r) => r.what === "homework").length).toBe(1);

        // Reverse input order (second listed before first) must still merge with first winning.
        const revRes = await replayDayDecisions(
          makeCtx(h),
          [
            {
              id: "d-r-2",
              day: TODAY,
              pupil: PUPILS.rigel.lms,
              field: "homework",
              kind: "homework_given",
              value: { due_on: "2027-01-20", units: ["ZZ01|12|2"] },
              source: "from_record",
              after_save: false,
              list: "second",
            },
            {
              id: "d-r-1",
              day: TODAY,
              pupil: PUPILS.rigel.lms,
              field: "homework",
              kind: "homework_given",
              value: { due_on: NEXT_LESSON },
              source: "memory",
              after_save: false,
              list: "first",
            },
          ],
          { tapPrefix: "tap-f1j-r4b" },
        );
        expect(spy.sent.length).toBe(2);
        expect(spy.sent[1]!["due_on"]).toBe(NEXT_LESSON);
        expect(spy.sent[1]!["units"]).toEqual(["ZZ01|12|2"]);
        expect(revRes.results.map((r) => r.outcome)).toEqual(["kept", "kept"]);
      } finally {
        spy.restore();
      }
      expect(judgeRuleDigest()).toBe(FROZEN_DIGEST);
    } finally {
      await h.close();
    }
  }, 20_000);
});
