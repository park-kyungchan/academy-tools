/**
 * C35: the tables of `specs/gang-a/copy.md` against the code of `copy/`. Every line with a word that closes, finishes, grades or leaves out
 * has a row that says on whose word, and so has every `continue`, which passes something over (`left.ts` holds only the kinds, see the second
 * test); and every kind of "Not entered" has a rule. What this cannot see: a line that drops something and holds none of these words. There the
 * second count (B24) stands for tests, answers, records and papers, and the walks C18, C30 to C33 and C36 to C40 for the rest.
 */
import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { KINDS, leftText, RULES, ruleOf, type Left } from "../left.ts";

const COPY = join(import.meta.dir, ".."), spec = readFileSync(join(COPY, "../../../specs/gang-a/copy.md"), "utf8");
/** The rows below a heading, each as its cells. */
const rows = (heading: string): string[][] => { const part = spec.split(`\n### ${heading}\n`)[1]?.split(/\n##/)[0] ?? ""; return part.split("\n").filter((l) => l.startsWith("| ")).slice(2).map((l) => l.split(" | ").map((c) => c.replace(/^\| | \|$/g, "").trim())); };
const code = (cell: string): string[] => [...cell.matchAll(/`([^`]+)`/g)].map((m) => m[1]!);
const files = readdirSync(COPY).filter((f) => f.endsWith(".ts")), lines = (f: string): string[] => readFileSync(join(COPY, f), "utf8").split("\n").filter((l) => !/^\s*(\/\/|\/\*|\*)/.test(l));
const WORDS = /"judge_(?:item|section)"|"end_book"|"call_marked"|"move_paper"|"close_\w+"|"complete_inquiry"|"checked_on_paper"|state: "(?:finished|marked)"|\bgrading: |graded\.add|\bfinish\(|ended\.set|toldBy\.set|closed\.push|judged\(|called\(|"waived"|"on_lms"\) continue|"supersedes"|score === 100|\bright: [^b]|\breplaced: [^b]|replaced (?:!==|===) |printedBy|\bprinted: [^b]|printed (?:!==|===) |answer\|teacher|\bcontinue\b|closes: !waits|!r\.retracted|h\.retracted\)|retracted = 0|mine\.has\(|course_key\) > 0|before\(r\.|x\.final === x\.r\.score/;

test("C35 every line that closes, finishes, grades or leaves out stands in the table, and only three words close", () => {
  const table = rows("What closes, finishes, grades or leaves out").map(([file, at, , word]) => ({ file: code(file!)[0]!, at: code(at!), word: word! }));
  expect(table.length).toBeGreaterThan(20);
  expect(files.filter((f) => f !== "left.ts").flatMap((f) => lines(f).filter((l) => WORDS.test(l) && !table.some((r) => r.file === f && r.at.some((c) => l.includes(c)))).map((l) => `${f}: ${l.trim().slice(0, 120)}`))).toEqual([]);
  // And no row speaks of code that is gone.
  expect(table.flatMap((r) => r.at.filter((c) => !lines(r.file).some((l) => l.includes(c))).map((c) => `${r.file}: ${c}`))).toEqual([]);
  expect(table.filter((r) => !/^(His|The LMS's mark|Version 6|Closes nothing)\b/.test(r.word)).map((r) => r.at)).toEqual([]);
});
test("C35 every kind of the report \"Not entered\" has a named rule, the same in the spec and in the code, and is counted in one place", () => {
  const told = Object.fromEntries(rows("Why something is not entered").map(([rule, , kinds]) => [code(rule!)[0]!, code(kinds!).sort()]));
  expect(told).toEqual(Object.fromEntries(Object.keys(RULES).map((r) => [r, Object.keys(KINDS).filter((k) => KINDS[k as Left].rule === r).sort()])));
  const all = files.filter((f) => f !== "left.ts").flatMap(lines).join("\n");
  expect(Object.keys(KINDS).filter((k) => !all.includes(`"${k}"`))).toEqual([]);
  expect(all.match(/left\.set\(/g)?.length).toBe(1);
  for (const k of Object.keys(KINDS) as Left[]) expect([k, ruleOf(leftText(k)), ruleOf(leftText(k, "a detail"))]).toEqual([k, KINDS[k].rule, KINDS[k].rule]);
});
