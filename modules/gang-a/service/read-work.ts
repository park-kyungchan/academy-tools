/**
 * Counts the work log as tools/baseline.py counted the terminal, so that both can stand side by side:
 * one line for each kind of job. It prints numbers only; the log holds nothing else.
 *
 *   bun service/read-work.ts <state directory>/work.jsonl [--since=YYYY-MM-DD] [--until=YYYY-MM-DD] [--zone=Asia/Seoul]
 *
 * wait: from a press until it was kept, or until what he pressed for was read back. wall: from the first sign of
 * the job (opened or pressed) to its last. more presses: those after the first of a job. corrections: presses that
 * correct a decision or replace a text. no: presses that were refused or came back as a question.
 */
import { readFileSync } from "node:fs";
import type { WorkLine } from "./work-log.ts";

export interface Row { job: string; jobs: number; per_day: number; presses: number; wait_med_s: number; wait_p90_s: number; wait_sum_min: number; wall_med_min: number; wall_p90_min: number; chars_med: number; chars_sum: number; more_presses: number; corrections: number; no: number; in_lesson_percent: number }

const at = (l: WorkLine): number => Date.parse(l.at);
const quantile = (xs: readonly number[], q: number): number => xs.toSorted((a, b) => a - b)[Math.max(0, Math.ceil(q * xs.length) - 1)] ?? 0;
const sum = (xs: readonly number[]): number => xs.reduce((a, b) => a + b, 0);
const round = (x: number): number => Math.round(x * 10) / 10;

export function count(lines: readonly WorkLine[], o: { since?: string | undefined; until?: string | undefined; zone?: string | undefined } = {}): { days: number; rows: Row[] } {
  const parts = new Intl.DateTimeFormat("sv-SE", { timeZone: o.zone ?? "Asia/Seoul", dateStyle: "short", timeStyle: "short" }), local = (l: WorkLine): [string, string] => parts.format(at(l)).split(" ") as [string, string];
  const wanted = lines.filter((l) => { const [d] = local(l); return (!o.since || d >= o.since) && (!o.until || d <= o.until); });
  // One job is one thing on one day; what comes back for the same day a week later is another.
  const jobs = Map.groupBy(wanted, (l) => `${l.job}|${l.id}|${local(l)[0]}`), days = new Set(wanted.map((l) => local(l)[0])).size;
  /** Part 1 is 15:00 to 17:30, part 2 18:30 to 21:00, as the baseline has it. */
  const inLesson = (l: WorkLine): boolean => { const t = local(l)[1]; return (t >= "15:00" && t < "17:30") || (t >= "18:30" && t < "21:00"); };
  const one = [...jobs.values()].map((ls) => {
    const presses = ls.filter((l) => l.ev === "press"), ends = ls.filter((l) => l.ev === "end").map(at);
    let wait = 0;
    for (const p of presses) { const end = p.is === "kept" ? ends.findIndex((e) => e >= at(p)) : -1; wait += end < 0 ? p.ms / 1000 : (ends.splice(end, 1)[0]! - at(p)) / 1000; }
    return { job: ls[0]!.job, presses, wait, wall: (Math.max(...ls.map(at)) - Math.min(...ls.map(at))) / 60_000, chars: sum(presses.map((p) => p.chars)) };
  }).filter((j) => j.presses.length > 0);
  const rows = [...Map.groupBy(one, (j) => j.job)].map(([job, js]): Row => {
    const all = js.flatMap((j) => j.presses), waits = js.map((j) => j.wait), walls = js.map((j) => j.wall), chars = js.map((j) => j.chars);
    return {
      job, jobs: js.length, per_day: round(js.length / days), presses: all.length, wait_med_s: round(quantile(waits, 0.5)), wait_p90_s: round(quantile(waits, 0.9)), wait_sum_min: round(sum(waits) / 60), wall_med_min: round(quantile(walls, 0.5)), wall_p90_min: round(quantile(walls, 0.9)),
      chars_med: quantile(chars, 0.5), chars_sum: sum(chars), more_presses: round((all.length - js.length) / js.length), corrections: all.filter((p) => p.fixes).length, no: all.filter((p) => p.is === "refused" || p.is === "question").length, in_lesson_percent: Math.round((100 * all.filter(inLesson).length) / all.length),
    };
  });
  return { days, rows: rows.toSorted((a, b) => b.wait_sum_min - a.wait_sum_min || (a.job < b.job ? -1 : 1)) };
}

if (import.meta.main) {
  const file = Bun.argv[2], option = (n: string): string | undefined => Bun.argv.find((a) => a.startsWith(`--${n}=`))?.slice(n.length + 3);
  if (!file || file.startsWith("--")) { console.error("usage: bun service/read-work.ts <work.jsonl> [--since=DAY] [--until=DAY] [--zone=ZONE]"); process.exit(2); }
  // A line cut off by a crash is one press less, no reason to count nothing.
  const lines = readFileSync(file, "utf8").split("\n").flatMap((l) => { try { return [JSON.parse(l) as WorkLine]; } catch { return []; } });
  const { days, rows } = count(lines, { since: option("since"), until: option("until"), zone: option("zone") });
  console.log(`days ${days}`);
  if (rows.length) console.log([Object.keys(rows[0]!), ...rows.map((r) => Object.values(r))].map((r) => r.join(" | ")).join("\n"));
}
