/**
 * Each source counted a second time, by SQL and by the names of files and not through the readers that the writer used: every row of a
 * source is in the store or named in the report as left out. What a reader drops, or the derivation forgets, shows here as a difference;
 * between the steps and the store it could not, for both come from that one reading.
 */
import { Database } from "bun:sqlite";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { copyTap, paperKey } from "../contract/keys.ts";
import { steadyKey } from "../contract/store/books.ts";
import type { Difference } from "./compare.ts";
import { TOOL, type Derived } from "./derive.ts";
import { notLive } from "./places.ts";
import type { Reader } from "./store.ts";

/** `rows` = `entered` + `left`, or something was lost without a word. */
export interface Tally { source: string; rows: number; entered: number; left: number }
export interface Tallied { counts: Tally[]; whose: Difference[] }
export const uneven = (all: readonly Tally[]): Tally[] => all.filter((x) => x.rows !== x.entered + x.left);

const asText = (v: unknown): string => (v === null || v === undefined ? "" : String(v));
const refKey = (v: unknown): string => {
  const k = (v as { native_key?: unknown } | undefined)?.native_key;
  return typeof k === "string" ? k : "";
};

export function tally(at: { memory: string; cache: string; days: string }, t: Reader, d: Pick<Derived, "rows">): Tallied {
  const old = new Database(notLive(at.memory), { readonly: true }), cache = new Database(notLive(at.cache), { readonly: true });
  try {
    const out: Tally[] = [], left = (of: Parameters<Derived["rows"]["get"]>[0]): number => d.rows.get(of) ?? 0;
    let fields = 0;
    for (const r of old.query("SELECT type, count(*) AS n, sum(CASE WHEN retracted <> 0 THEN 1 ELSE 0 END) AS gone FROM heads GROUP BY type ORDER BY type").all() as { type: string; n: number; gone: number }[]) {
      const here = t.all(r.type).filter((o) => r.type !== "observation" || o.props["tool"] !== TOOL);
      out.push({ source: `version 6: ${r.type}`, rows: r.n, entered: here.length, left: r.gone });
      fields += here.reduce((n, o) => n + Object.keys(o.props).length, 0);
    }
    out.push({ source: "version 6: fields", rows: (old.query("SELECT count(*) AS n FROM heads AS h, json_each(h.fields) AS f WHERE h.retracted = 0").get() as { n: number }).n, entered: fields, left: left("fields") });
    const oldStudents = old.query("SELECT key, json_extract(fields, '$.student_id.value') AS id FROM heads WHERE type = 'student' AND retracted = 0").all() as { key: string; id: string | number | null }[];
    const wordToLms = new Map<string, string>(), oldLms = new Set<string>();
    for (const r of oldStudents) {
      const id = asText(r.id);
      if (id) { wordToLms.set(r.key, id); oldLms.add(id); }
    }
    const his = (old.query("SELECT json_group_array(json_extract(fields, '$.student_id.value')) AS list FROM heads WHERE type = 'student' AND retracted = 0").get() as { list: string }).list;
    const rows = (table: string): number => (cache.query(`SELECT count(*) AS n FROM ${table} WHERE student_id IN (SELECT value FROM json_each(?))`).get(his) as { n: number }).n;
    const count = (sql: string, ...list: string[]): number => (cache.query(sql).get(...list) as { n: number }).n;
    // Tests of which only answers are there are tests too, and answers that name no pupil may be his.
    const bare = count("SELECT count(*) AS n FROM (SELECT student_id, testing_no FROM object_attempt_item WHERE student_id IN (SELECT value FROM json_each(?)) EXCEPT SELECT student_id, testing_no FROM object_assessment_result)", his), nobodys = count("SELECT count(*) AS n FROM object_attempt_item WHERE coalesce(student_id, '') = ''");
    out.push({ source: "cache: tests of his pupils", rows: rows("object_assessment_result") + bare, entered: t.all("sitting").length, left: left("tests") });
    out.push({ source: "cache: answers", rows: rows("object_attempt_item") + nobodys, entered: t.all("attempt_item").length, left: left("answers") });
    out.push({ source: "cache: lesson records", rows: rows("object_lesson_record"), entered: t.all("lesson_record").length, left: left("records") });
    const daysDir = notLive(at.days);
    const dayFiles = (readdirSync(daysDir, { recursive: true }) as string[]).filter((x) => /^\d{8}\/manifests\/[^/]+\.json$/.test(x)).sort();
    out.push({ source: "day files: paper files", rows: dayFiles.length, entered: t.all("paper").length, left: left("papers") });

    // Every store row of the four kinds checked independently against its source row under the same LMS student_id.
    const whose: Difference[] = [];
    const lmsOf = new Map<string, string>();
    for (const st of t.all("student")) {
      const id = asText(st.props["student_id"]);
      if (id) lmsOf.set(st.key, id);
    }
    const pupilOf = (props: Record<string, unknown>): string => lmsOf.get(refKey(props["student"])) ?? "";

    const sourceTests = new Map<string, Set<string>>();
    for (const r of cache.query("SELECT student_id, testing_no FROM object_assessment_result WHERE student_id IN (SELECT value FROM json_each(?)) UNION SELECT student_id, testing_no FROM object_attempt_item WHERE student_id IN (SELECT value FROM json_each(?))").all(his, his) as { student_id: string | number; testing_no: string | number }[]) {
      const lms = asText(r.student_id), set = sourceTests.get(lms) ?? new Set<string>();
      set.add(asText(r.testing_no)); sourceTests.set(lms, set);
    }
    for (const o of t.all("sitting")) {
      const lms = pupilOf(o.props), testing = o.key.startsWith("lms:") ? o.key.slice(4) : "";
      if (!lms || !testing || !sourceTests.get(lms)?.has(testing)) whose.push({ what: "whose", type: "sitting", key: o.key, fields: ["student"] });
    }

    const sourceAnswers = new Map<string, Set<string>>();
    for (const r of cache.query("SELECT student_id, testing_no, ordinal FROM object_attempt_item WHERE student_id IN (SELECT value FROM json_each(?))").all(his) as { student_id: string | number; testing_no: string | number; ordinal: string | number }[]) {
      const lms = asText(r.student_id), set = sourceAnswers.get(lms) ?? new Set<string>();
      set.add(`${asText(r.testing_no)}|${asText(r.ordinal)}`); sourceAnswers.set(lms, set);
    }
    for (const o of t.all("attempt_item")) {
      const lms = pupilOf(o.props), sit = refKey(o.props["sitting"]);
      const testing = sit.startsWith("lms:") ? sit.slice(4) : "", ordinal = asText(o.props["number"]);
      const keyOk = o.key === `lms:${testing}|${ordinal}`;
      if (!lms || !testing || !ordinal || !keyOk || !sourceAnswers.get(lms)?.has(`${testing}|${ordinal}`)) whose.push({ what: "whose", type: "attempt_item", key: o.key, fields: ["student"] });
    }

    const sourceRecords = new Map<string, { progress: string; homework: string }[]>();
    for (const r of cache.query("SELECT student_id, lesson_date, progress, homework FROM object_lesson_record WHERE student_id IN (SELECT value FROM json_each(?))").all(his) as { student_id: string | number; lesson_date: string; progress: string | null; homework: string | null }[]) {
      const k = `${asText(r.student_id)}|${asText(r.lesson_date)}`, list = sourceRecords.get(k) ?? [];
      list.push({ progress: asText(r.progress), homework: asText(r.homework) }); sourceRecords.set(k, list);
    }
    for (const o of t.all("lesson_record")) {
      const stKey = refKey(o.props["student"]), lms = lmsOf.get(stKey) ?? "", day = typeof o.props["lesson_on"] === "string" ? o.props["lesson_on"] : "";
      const recRows = lms && day ? sourceRecords.get(`${lms}|${day}`) : undefined;
      if (!recRows?.length || o.key !== `${stKey}|${day}`) {
        whose.push({ what: "whose", type: "lesson_record", key: o.key, fields: ["student"] });
      } else {
        const progress = asText(o.props["progress"]), homework = asText(o.props["homework"]);
        if (!recRows.some((r) => r.progress === progress && r.homework === homework)) {
          const mismatch: string[] = [];
          if (!recRows.some((r) => r.progress === progress)) mismatch.push("progress");
          if (!recRows.some((r) => r.homework === homework)) mismatch.push("homework");
          if (!mismatch.length) mismatch.push("progress", "homework");
          whose.push({ what: "whose", type: "lesson_record", key: o.key, fields: mismatch });
        }
      }
    }

    const byPaperKey = new Map<string, { lms: string; paperNo: string }>();
    for (const rel of dayFiles) {
      const parts = rel.split("/"), file = `${parts[0]}/${parts[2]}`;
      const m = JSON.parse(readFileSync(join(daysDir, rel), "utf8")) as { student?: unknown; lmsSaveAttempt?: { readbackVerified?: unknown; paperNo?: unknown } };
      const rawPupil = typeof m?.student === "string" || typeof m?.student === "number" ? String(m.student) : "";
      const paperNo = m?.lmsSaveAttempt?.readbackVerified === true ? asText(m.lmsSaveAttempt.paperNo) : "";
      const lms = wordToLms.get(rawPupil) ?? (oldLms.has(rawPupil) ? rawPupil : "");
      byPaperKey.set(paperKey(copyTap(steadyKey("x", `paper|${file}`).slice(2))), { lms, paperNo });
    }
    for (const o of t.all("paper")) {
      const lms = pupilOf(o.props), src = byPaperKey.get(o.key), no = asText(o.props["lms_paper_no"]);
      if (!lms || !src?.lms || src.lms !== lms) whose.push({ what: "whose", type: "paper", key: o.key, fields: ["student"] });
      else if (no && src.paperNo !== no) whose.push({ what: "whose", type: "paper", key: o.key, fields: ["lms_paper_no"] });
    }

    return { counts: out, whose };
  } finally { old.close(); cache.close(); }
}
