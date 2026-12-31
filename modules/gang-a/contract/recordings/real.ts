#!/usr/bin/env bun
/**
 * Asks the REAL edu-ops of this host and writes every answer down, outside the repository. It can not write anything there: no kind is
 * unlocked, so `buildArgv` makes no argument list for an effect, and what only tells a ledger (class `local`) is refused by name.
 *
 *   bun contract/recordings/real.ts <calls.json> <directory outside the repository>
 *
 * `calls.json` is a list of `{ op, input, about }`. One call after another, with a pause while somebody else holds the account.
 */
import { appendFileSync, mkdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { buildArgv, describeOp, judge, type Ended, type OpId } from "../ops/table.ts";
import { stripStudentMemoFromAnswer } from "../student-memo.ts";

/** Local ones that only make or check a file; `resolve` and `abandon` would change what edu-ops believes. */
const LOCAL: readonly OpId[] = ["dailyrecord.check", "print.plan", "print.status", "exam.draft", "exam.pool_plan", "exam.save_plan", "exam.assign_plan"];
/** The answers to items are for the screen alone, and here every answer becomes a line of a file (R61). */
export const mayAsk = (op: OpId): boolean => { const { class: c, screenOnly } = describeOp(op); if (screenOnly) return false; return c === "read" || c === "render" || (c === "local" && LOCAL.includes(op)); };

export interface RealCall { op: OpId; input: Record<string, unknown>; about: string }
export interface RealAnswer extends RealCall { at: string; ms: number; argv: string[]; exit: number | null; answer: Record<string, unknown> | null }

/** One reading; busy is asked again for at most ten minutes. */
export async function ask(c: RealCall, pause: (ms: number) => Promise<void> = Bun.sleep): Promise<RealAnswer> {
  if (!mayAsk(c.op)) throw new Error(`${c.op} is no reading`);
  const b = buildArgv(c.op, c.input, new Set());
  if (!b.ok) throw new Error(`${c.op}: ${b.code} ${b.field}`);
  for (let n = 0; ; n++) {
    const at = new Date().toISOString(), from = performance.now();
    const p = Bun.spawn([b.program, ...b.argv], { stdout: "pipe", stderr: "ignore", timeout: b.timeoutS * 1000 });
    const stdout = await new Response(p.stdout).text(), code = await p.exited, exit = p.signalCode ? null : code;
    const e: Ended = { exit, stdout, stderr: "" };
    if (judge(c.op, e).is === "busy" && n < 40) { await pause(15_000); continue; }
    let answer: Record<string, unknown> | null = null;
    try { answer = stripStudentMemoFromAnswer(JSON.parse(stdout)).value as Record<string, unknown>; } catch { /* kept as null */ }
    return { ...c, at, ms: Math.round(performance.now() - from), argv: b.argv, exit, answer };
  }
}

if (import.meta.main) {
  const [calls, dir] = process.argv.slice(2);
  if (!calls || !dir) { console.error("which calls, and where to?"); process.exit(64); }
  if (`${resolve(dir)}/`.startsWith(`${resolve(import.meta.dir, "../../../..")}/`)) { console.error("real answers never lie in the repository"); process.exit(64); }
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  for (const c of JSON.parse(readFileSync(calls, "utf8")) as RealCall[]) {
    const a = await ask(c), o = judge(c.op, { exit: a.exit, stdout: a.answer ? JSON.stringify(a.answer) : "", stderr: "" });
    const line = { ...a, answer: stripStudentMemoFromAnswer(a.answer).value as Record<string, unknown> | null };
    appendFileSync(join(dir, "real.jsonl"), `${JSON.stringify(line)}\n`, { mode: 0o600 });
    // Never a name or a number on the terminal.
    console.log(`${c.op} ${o.is}${"code" in o ? ` ${o.code}` : ""} ${a.ms} ms`);
    await Bun.sleep(500);
  }
}
