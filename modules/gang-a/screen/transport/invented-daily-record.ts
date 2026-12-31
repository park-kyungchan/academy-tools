/**
 * Invented `daily_record` state for `InventedClass` (order record6, point 13):
 * - Ordinary day in Korean (Altair, `p-invented-4`): three sections, DailyTest 90 points, two-line homework.
 * - Messy day (Rigel, `p-invented-2`): assumed step, unmarked test, a code of his own (70) beside a text that says 90.
 * - Absent pupil (Mira, `p-invented-3`): attendance N.
 * - Vega (`p-invented-1`) starts from the contract fixture so existing Q22/Q25 tests keep working unchanged.
 * Handles `write_record`, `approve_text`, and `cancel` with new revisions.
 */
import { recordKey } from "../../contract/keys.ts";
import { dashed } from "../../contract/rules.ts";
import type { PressAnswer } from "../../contract/messages/api.ts";
import type { Press } from "../../contract/messages/press.ts";
import type { BoardRow } from "../../contract/schema/functions.ts";
import { PUPILS, TODAY } from "../../contract/invented/class.ts";

interface RecordState {
  key: string;
  revision: string;
  props: Record<string, unknown>;
}

const SNAKE_TO_CAMEL: Readonly<Record<string, string>> = {
  progress: "progress", homework: "homework", lesson_memo: "lessonMemo",
  attendance: "attendance", daily_test: "dailyTestAssessment", previous_homework: "previousHomeworkAssessment",
};

const EMPTY_ROW = { records: [{ lessonDate: TODAY, recordStatus: "observed", reportState: "not_created", fields: [] }] };

function initialFacts(student: string, day: string): Record<string, unknown> {
  if (student === PUPILS.altair.key) {
    return {
      row: EMPTY_ROW,
      decided: [],
      day_told: [
        { what: "verdict", key: "v-inv-1", unit: "ZZ01|11|1", title: "소인수분해 1단계", text: "소인수분해 1단계", book: "오러리 1-1", level: "", state: "done", n: 0, copied: 0, paper_no: "" },
        { what: "verdict", key: "v-inv-2", unit: "ZZ01|11|2", title: "소인수분해 2단계", text: "소인수분해 2단계", book: "오러리 1-1", level: "", state: "done", n: 0, copied: 0, paper_no: "" },
        { what: "verdict", key: "v-inv-3", unit: "ZZ01|12|1", title: "최대공약수 1단계", text: "최대공약수 1단계", book: "오러리 1-1", level: "", state: "done", n: 0, copied: 0, paper_no: "" },
        { what: "daily_test", key: "own:inv-dt-90", unit: "ZZ01|11", title: "소인수분해", book: "오러리 1-1", level: "basic", text: "90", state: "marked", n: 10, copied: 0, paper_no: "" },
        { what: "homework", key: "h-inv-2lines", unit: "", title: "", book: "", level: "", text: "2027-01-18까지\n소인수분해 2단계 1~10번\n최대공약수 1단계 1~8번", state: "given", n: 18, copied: 0, paper_no: "" },
      ],
      tests: [{ key: "own:inv-dt-90", kind: "daily_test", section: "ZZ01|11", paper_no: "", day_known: 1, ungraded: 0, points: "90", lms_points: "", marked_wrong: 0, items: 10, wrong: 1, paper_only: 0 }],
      reminders: [],
      proposal: { composed: { progress: [] }, suggestions: [{ field: "dailyTestAssessment", value: "9", sources: ["own:inv-dt-90"] }] },
    };
  }
  if (student === PUPILS.rigel.key) {
    return {
      row: EMPTY_ROW,
      decided: [{ key: "d-inv-assumed", kind: "judge_section", choice: "assumed", proven: 0, object: `section_state:${student}|ZZ01|12|1`, label: "최대공약수 1단계" }],
      day_told: [
        { what: "daily_test", key: "own:inv-dt-unmarked", unit: "ZZ01|12", title: "최대공약수", book: "오러리 1-1", level: "basic", text: "", state: "ungraded", n: 10, copied: 0, paper_no: "" },
      ],
      tests: [{ key: "own:inv-dt-unmarked", kind: "daily_test", section: "ZZ01|12", paper_no: "", day_known: 1, ungraded: 1, points: "", lms_points: "", marked_wrong: 0, items: 10, wrong: 0, paper_only: 0 }],
      reminders: [],
      proposal: { composed: { progress: [] }, suggestions: [{ field: "dailyTestAssessment", value: "7", sources: [] }] },
    };
  }
  if (student === PUPILS.mira.key) {
    return {
      row: EMPTY_ROW,
      decided: [],
      day_told: [{ what: "attendance", key: "att-inv-mira", unit: "", title: "", book: "", level: "", text: "", state: "N", n: 0, copied: 0, paper_no: "" }],
      tests: [],
      reminders: [],
      proposal: { composed: { progress: [] }, suggestions: [] },
    };
  }
  // Vega (`p-invented-1`) keeps contract fixture defaults for existing tests.
  void day;
  return {};
}

function initialProps(student: string): Record<string, unknown> {
  if (student === PUPILS.altair.key) return { own_fields: [] };
  if (student === PUPILS.rigel.key) {
    return {
      progress: "- 오러리 1-1, 소인수분해 DailyTest 기본 90점",
      homework: "",
      lesson_memo: "",
      attendance: "Y",
      daily_test: "7",
      own_fields: ["progress", "daily_test"],
    };
  }
  if (student === PUPILS.mira.key) {
    return { progress: "", homework: "", lesson_memo: "", attendance: "N", own_fields: [] };
  }
  return { progress: "Prime factors, step 2", homework: "- until 2027-01-18: step 2", attendance: "Y" };
}

export interface RecordStanding {
  object: string;
  revision: string;
  label: string;
  at: string;
  device: string;
  fields: Record<string, string>;
}

export interface InventedDailyRecord {
  extra(student: string, day: string): { facts: Record<string, unknown>; saw: Record<string, string> } | undefined;
  revisionOf(key: string): string | undefined;
  standing(key: string): RecordStanding | undefined;
  write(p: Extract<Press, { do: "write_record" }>, existing?: BoardRow): { answer: PressAnswer; row: BoardRow };
  notHere(p: Extract<Press, { do: "not_here" }>): BoardRow;
  approve(p: Extract<Press, { do: "approve_text" }>, existing?: BoardRow): { revision: string; row: BoardRow } | undefined;
  keepThere(key: string, revision: string): void;
}

export function inventedDailyRecord(nextRev: () => string, day: string, now: () => string): InventedDailyRecord {
  const records = new Map<string, RecordState>();
  const get = (student: string, d: string): RecordState => {
    const key = recordKey(student, d);
    let rec = records.get(key);
    if (!rec) {
      rec = { key, revision: student === PUPILS.vega.key ? "r1" : `dr-seed-${student}`, props: initialProps(student) };
      records.set(key, rec);
    }
    return rec;
  };
  const boardRow = (rec: RecordState, student: string, d: string, existing?: BoardRow): BoardRow => ({
    part: "record", student, key: rec.key, revision: rec.revision,
    about: "", label: d, state: String(rec.props["state"] ?? "draft"),
    kind: typeof rec.props["attendance"] === "string" ? rec.props["attendance"] : existing?.kind ?? "",
    day: d, n: Number(rec.props["version"] ?? 1),
    text: typeof rec.props["absent_reason"] === "string" ? rec.props["absent_reason"] : existing?.text ?? "",
    early: 0, copied: 0, was: "",
  });

  return {
    extra(student, d = day) {
      const key = recordKey(student, d);
      // Vega keeps contract fixture defaults until mutated so tests injecting custom fixtures work untouched.
      if (student === PUPILS.vega.key && !records.has(key)) return undefined;
      const rec = get(student, d);
      const base = initialFacts(student, d);
      return {
        facts: { ...base, record: structuredClone(rec) },
        saw: { [`lesson_record:${rec.key}`]: rec.revision },
      };
    },
    revisionOf(key) {
      return records.get(key)?.revision;
    },
    standing(key) {
      const rec = records.get(key);
      if (!rec) return undefined;
      const fields: Record<string, string> = {};
      for (const [snake, v] of Object.entries(rec.props)) {
        if (SNAKE_TO_CAMEL[snake] && typeof v === "string") fields[snake] = v;
      }
      return {
        object: `lesson_record:${rec.key}`,
        revision: rec.revision,
        label: String(rec.props["state"] ?? "draft"),
        at: now(),
        device: "phone",
        fields,
      };
    },
    write(p, existing) {
      const rec = get(p.student, p.day);
      const obj = `lesson_record:${rec.key}`;
      const nextProps: Record<string, unknown> = { ...rec.props };
      for (const [k, v] of Object.entries(p.text)) {
        if (typeof v !== "string") continue;
        nextProps[k] = ["progress", "homework", "lesson_memo"].includes(k) ? dashed(v) : v;
      }
      const curOwn = new Set(Array.isArray(nextProps["own_fields"]) ? (nextProps["own_fields"] as string[]) : []);
      for (const f of p.own_fields ?? []) curOwn.add(f);
      for (const f of p.given_back ?? []) curOwn.delete(f);
      if (p.own_fields !== undefined || p.given_back !== undefined || Array.isArray(rec.props["own_fields"])) {
        nextProps["own_fields"] = [...curOwn];
      }
      if (p.notices) nextProps["told_notices"] = JSON.stringify(p.notices);
      nextProps["version"] = Number(rec.props["version"] ?? 0) + 1;
      nextProps["written_at"] = now();
      rec.props = nextProps;
      rec.revision = nextRev();
      return {
        row: boardRow(rec, p.student, p.day, existing),
        answer: { is: "kept", tap: p.tap, again: false, seq: 0, revisions: { [obj]: rec.revision } },
      };
    },
    notHere(p) {
      const rec = get(p.student, p.day);
      rec.props = {
        ...rec.props,
        state: String(rec.props["state"] ?? "draft"),
        attendance: p.here ? "Y" : "N",
        absent_reason: p.here ? "" : p.reason!,
        version: Number(rec.props["version"] ?? 0) + 1,
        written_at: now(),
      };
      rec.revision = nextRev();
      return boardRow(rec, p.student, p.day);
    },
    approve(p, existing) {
      if (p.kind !== "daily_record") return undefined;
      const rec = get(p.subject, p.day);
      rec.props = { ...rec.props, state: "approved" };
      rec.revision = nextRev();
      return { revision: rec.revision, row: boardRow(rec, p.subject, p.day, existing) };
    },
    keepThere(key, revision) {
      const cut = key.indexOf("|");
      if (cut < 0) return;
      const rec = get(key.slice(0, cut), key.slice(cut + 1));
      rec.props = { ...rec.props, state: "on_lms" };
      rec.revision = revision;
    },
  };
}
