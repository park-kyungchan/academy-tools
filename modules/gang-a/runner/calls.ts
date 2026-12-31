/** The one place that starts `edu-ops` and its neighbour. An argument list, never a shell; what it answers is judged elsewhere (ops/table.ts). */
import { readdirSync, readFileSync } from "node:fs";
import type { Run } from "../contract/job/carry-out.ts";

const MARK = "GANG_A_RUNNER";
/** All that `edu-ops` needs of us. It reads its own credentials; none ever comes through here. */
const environment = (mark: string): Record<string, string> => ({ PATH: process.env["PATH"] ?? "/usr/local/bin:/usr/bin:/bin", HOME: process.env["HOME"] ?? "/root", LANG: "C.UTF-8", [MARK]: mark });

/** `mark`: something that only this runner has; by it a runner that comes back finds a call that outlived the one before. */
export const programs = (o: { edu_ops: string; drive_upload: string }, mark: string, more: Record<string, string> = {}): Run => async (program, argv, timeoutS) => {
  // A group of its own: edu-ops starts a worker, and a worker that goes on after its time could still do what we have given up on.
  const p = Bun.spawn([program === "edu-ops" ? o.edu_ops : o.drive_upload, ...argv], { stdin: "ignore", stdout: "pipe", stderr: "ignore", detached: true, env: { ...environment(mark), ...more } });
  const kill = setTimeout(() => { try { process.kill(-p.pid, "SIGKILL"); } catch { /* it has just ended */ } }, timeoutS * 1000);
  try {
    const stdout = await new Response(p.stdout).text();
    await p.exited;
    return { exit: p.signalCode ? null : p.exitCode, stdout, stderr: "" };
  } finally { clearTimeout(kill); }
};

/** Calls of an earlier runner that still go on: it was killed, they were not. */
export function orphans(mark: string): number[] {
  const mine = `${MARK}=${mark}`;
  return readdirSync("/proc").filter((n) => /^\d+$/.test(n) && Number(n) !== process.pid).filter((n) => {
    try { return readFileSync(`/proc/${n}/environ`, "utf8").split("\0").includes(mine); } catch { return false; }
  }).map(Number);
}
/** No look and no call before they have ended: a look beside a call that still works would find nothing and be wrong. */
export async function outlive(mark: string, longestS: number, wait: () => Promise<void> = () => Bun.sleep(500), now: () => number = Date.now): Promise<number> {
  const end = now() + longestS * 1000;
  let seen = 0;
  for (let all = orphans(mark); all.length; all = orphans(mark)) {
    seen = Math.max(seen, all.length);
    if (now() > end) for (const pid of all) try { process.kill(-pid, "SIGKILL"); } catch { try { process.kill(pid, "SIGKILL"); } catch { /* ended */ } }
    await wait();
  }
  return seen;
}
