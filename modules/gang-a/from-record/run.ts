#!/usr/bin/env bun
/**
 * Read back one named lesson day from saved records into a store of version 7.
 *
 *   bun from-record/run.ts --store=<dir> --day=<YYYY-MM-DD> [--student=<key>] [--records=<file>]
 *                          [--way=read_back|terminal] [--said=<sentence>]
 *                          [--rest [--from=<dir> --days=<dir> [--pupils=<file>]]]
 *                          [--steps-out=<file>]
 *
 * Never opens a live store (`copy/places.ts`). Without `--rest`, only `set_homework` runs.
 * With `--rest`, also writes the day's `lesson_record` and `paper` rows using copy's exact keys.
 * A row that already stands and differs is reported and never overwritten.
 */
import { createHash } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { parseArgs } from "node:util";
import { canonical } from "../contract/canonical.ts";
import type { StoreAction } from "../contract/effect/store.ts";
import type { Books } from "../contract/store/books.ts";
import { asSix } from "../copy/back.ts";
import { correctedCopies, correctedWith } from "../copy/corrected.ts";
import { CopyRefusal, mayWrite, notLive, writeWhole } from "../copy/places.ts";
import { readList } from "../copy/pupils.ts";
import { sources as loadSources, faultOf } from "../copy/run.ts";
import { Engine, settle, type Target } from "../copy/store.ts";
import {
  derive,
  homeworkStepsFromRecords,
  pupilsFromStore,
  readRecordsFile,
  recordsFromStore,
  restStepsForDay,
  runFromRecord,
  type HomeworkWay,
  type SavedRecord,
} from "./derive.ts";

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const clock = (): string => `${new Date().toISOString().slice(0, 19)}Z`;
const TEXTS = ["store", "day", "student", "records", "way", "said", "from", "days", "pupils", "steps-out"] as const;

export interface RecordedBatch {
  domain: string;
  agent?: string;
  session?: string;
  request_id: string;
  actions: StoreAction[];
}

export interface StepsOut {
  day: string;
  batches: RecordedBatch[];
  sha256: string;
}

export function stepsOutJson(day: string, batches: readonly RecordedBatch[]): string {
  const body = { day, batches: [...batches] };
  const sha256 = createHash("sha256").update(canonical(body)).digest("hex");
  return `${JSON.stringify({ ...body, sha256 }, null, 2)}\n`;
}

function recordAccepted(inner: Engine, out: RecordedBatch[]): Target {
  return {
    all: (type) => inner.all(type),
    fn: (name, args) => inner.fn(name, args),
    batch: (b, now, by) => {
      const r = inner.batch(b, now, by);
      if (r.ok && !r.again) {
        out.push(structuredClone({
          domain: inner.domain,
          ...(by ? { agent: by.agent, session: by.session } : {}),
          ...b,
        }));
      }
      return r;
    },
  };
}

export function main(argv: string[], given: { books?: Books; now?: string } = {}): number {
  const { values } = parseArgs({
    args: argv,
    allowPositionals: false,
    options: {
      ...Object.fromEntries(TEXTS.map((n) => [n, { type: "string" as const }])),
      rest: { type: "boolean" },
    },
  });
  const v = values as Partial<Record<(typeof TEXTS)[number], string>> & { rest?: boolean };
  const need = (n: (typeof TEXTS)[number]): string => {
    const x = v[n];
    if (!x) throw new CopyRefusal("option_missing", `--${n}`);
    return x;
  };
  const day = need("day");
  if (!DAY.test(day)) throw new CopyRefusal("option_wrong", "--day=<YYYY-MM-DD>");
  const way = (v.way ?? "read_back") as HomeworkWay;
  if (way !== "read_back" && way !== "terminal") throw new CopyRefusal("option_wrong", "--way=read_back|terminal");

  const storeDir = notLive(need("store"));
  if (v.records) notLive(v.records);
  if (v.from) notLive(v.from);
  if (v.days) notLive(v.days);
  if (v.pupils) notLive(v.pupils);
  const stepsOut = v["steps-out"] ? mayWrite(v["steps-out"]) : undefined;

  const t = new Engine(storeDir);
  const accepted: RecordedBatch[] = [];
  const target: Target = stepsOut ? recordAccepted(t, accepted) : t;
  const records: SavedRecord[] = v.records ? readRecordsFile(v.records) : recordsFromStore(t, day, v.student);

  let derived = undefined;
  if (v.rest && v.from && v.days) {
    const list = v.pupils ?? join(v.from, "pupils.json");
    // After the move `--from` holds the store of version 7 itself, and what is made of the sources needs it as version 6 had it.
    const s = loadSources(v.from, v.days, list, given.books, (seven) => ({ memory: asSix(t, seven.first), corrected: correctedWith(list, correctedCopies(t)) }));
    // One who came by the screen stands in the store and on no list.
    const pupils = { ...pupilsFromStore(t), ...(v.pupils ? readList(v.pupils) : {}) };
    derived = derive(s, pupils, day);
    // If no `--records` was passed and `--from` gave records for the day, merge those for `--rest` & homework.
    const fromDay = s.cache.records
      .filter((r) => r.day === day && r.cut === 0 && Boolean(r.progress || r.homework || r.memo))
      .map((r): SavedRecord => ({
        student: pupils[Object.keys(pupils).find((slug) => s.memory.objects.some((o) => o.type === "student" && o.key === slug && String(o.props["student_id"] ?? "") === r.pupil)) ?? ""] ?? r.pupil,
        lesson_on: r.day,
        homework: r.homework,
        progress: r.progress,
        lesson_memo: r.memo,
        attendance: r.attendance,
        daily_test: r.dailyTest,
        previous_homework: r.previousHomework,
        read_at: r.readAt,
      }));
    if (!v.records && fromDay.length) records.splice(0, records.length, ...fromDay);
  }

  const res = runFromRecord(target, {
    day,
    student: v.student,
    way,
    said: v.said,
    records,
    derived,
    rest: v.rest === true,
    editions: derived?.editions,
    now: given.now ?? clock(),
  });
  settle(t.dir);
  if (stepsOut) {
    mkdirSync(dirname(stepsOut), { recursive: true, mode: 0o700 });
    writeWhole(stepsOut, stepsOutJson(day, accepted));
  }

  const say = (line: string): void => { process.stdout.write(`${line}\n`); };
  say(`from-record ${day}${v.rest ? " --rest" : ""}: ${res.written.steps} steps written (${res.written.actions} actions), ${res.homework.skipped.length} skipped, ${res.written.drift.length} differ and were left`);
  if (res.homework.skipped.length) {
    const counts = new Map<string, number>();
    for (const s of res.homework.skipped) counts.set(s.reason, (counts.get(s.reason) ?? 0) + 1);
    const parts = [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([reason, n]) => `${reason} ${n}`);
    say(`skipped: ${parts.join(", ")}`);
  }
  for (const d of res.written.drift) say(`drift ${d.type} ${d.key}: ${d.fields.join(", ")}`);
  return res.written.drift.length ? 1 : 0;
}

if (import.meta.main) {
  try {
    process.exit(main(process.argv.slice(2)));
  } catch (e) {
    process.stderr.write(`${faultOf(e)}\n`);
    process.exit(2);
  }
}

export { homeworkStepsFromRecords, restStepsForDay };
