/**
 * Order K7 proof tests for `service/jobs.ts` and `service/answers.ts`:
 * 1) Fast `away` (< 50 ms) must tell the failure once and must NOT loop via `ready`.
 * 2) Non-`away` refusal is kept for 10 min, and explicit `again: true` bypasses what is kept.
 */
import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ITEM_TYPES, PUPILS, TODAY } from "../../contract/invented/class.ts";
import type { Call } from "../../contract/job/kind.ts";
import { jobAsk, type JobAnswer } from "../../contract/messages/api.ts";
import type { Outcome } from "../../contract/ops/table.ts";
import { memoryStore } from "../../contract/schema/try/rules.ts";
import { Jobs, type OpAnswers } from "../jobs.ts";
import { MemoryOnt } from "./house.ts";

const NOW = "2027-01-11T09:30:00Z";
const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

function makeJobs(ops: OpAnswers, ready?: (kind: string, input: Record<string, unknown>) => void) {
  const m = memoryStore();
  const store = new MemoryOnt(m, () => new Date(NOW), () => Promise.resolve());
  const dir = mkdtempSync(join(tmpdir(), "k7-jobs-"));
  dirs.push(dir);
  const jobs = new Jobs({ store, ops, now: () => Date.parse(NOW), dir, ...(ready ? { ready } : {}) });
  return { jobs };
}

test("K7.1 fast away (< 50 ms) tells the failure once and does not fire ready into a loop", async () => {
  let calls = 0;
  let readyCalls = 0;
  let jobs!: Jobs;
  const ops: OpAnswers = {
    ask: async () => {
      calls++;
      return { is: "refused", code: "academy_transport_failed", away: true };
    },
    others: async () => ({}),
  };
  ({ jobs } = makeJobs(ops, (kind, input) => {
    readyCalls++;
    if (calls < 5) void jobs.view(kind, jobAsk.parse({ input, edits: { tray: "similar_items" }, size: "pc" }));
  }));

  const ans = await jobs.view("clinic", jobAsk.parse({ input: { student: PUPILS.mira.key, day: TODAY }, edits: { tray: "similar_items" }, size: "pc" }));
  await Bun.sleep(40);
  expect(ans?.code).toBe("academy_transport_failed");
  expect(readyCalls).toBe(0);
  expect(calls).toBe(1);
});

test("K7.1 slow away (> 50 ms) fires ready once and the follow-up ask gets the failure without re-reading", async () => {
  let calls = 0;
  let readyCalls = 0;
  let readyAt!: PromiseWithResolvers<{ kind: string; input: Record<string, unknown> }>;
  readyAt = Promise.withResolvers();
  const ops: OpAnswers = {
    ask: async () => {
      calls++;
      await Bun.sleep(70);
      return { is: "refused", code: "academy_transport_failed", away: true };
    },
    others: async () => ({}),
  };
  const { jobs } = makeJobs(ops, (kind, input) => {
    readyCalls++;
    readyAt.resolve({ kind, input });
  });

  const first = await jobs.view("clinic", jobAsk.parse({ input: { student: PUPILS.mira.key, day: TODAY }, edits: { tray: "similar_items" }, size: "pc" }));
  expect(first?.code).toBe("reading");
  const ev = await readyAt.promise;
  const second = await jobs.view(ev.kind, jobAsk.parse({ input: ev.input, edits: { tray: "similar_items" }, size: "pc" }));
  await Bun.sleep(20);
  expect(second?.code).toBe("academy_transport_failed");
  expect(readyCalls).toBe(1);
  expect(calls).toBe(1);
});

test("K7.2 non-away refusal is kept for 10 min; explicit again bypasses the cached refusal and reads anew", async () => {
  let calls = 0;
  let refuse = true;
  const ops: OpAnswers = {
    ask: async (c: Call): Promise<Outcome> => {
      if (c.op === "item_bank.find") {
        calls++;
        if (refuse) return { is: "refused", code: "read_failed" };
        return {
          is: "ok",
          data: { items: [], totalCount: 0, missing: { nothing: true, types: [{ type: ITEM_TYPES[0].key, name: ITEM_TYPES[0].label, items: 0, cached: 0, unit: "11" }] } },
        };
      }
      return { is: "refused", code: "read_failed" };
    },
    others: async () => ({}),
  };
  const { jobs } = makeJobs(ops);
  const baseAsk = { input: { student: PUPILS.mira.key, day: TODAY }, edits: { tray: "similar_items" }, size: "pc" as const };

  const a1 = (await jobs.view("clinic", jobAsk.parse(baseAsk))) as JobAnswer;
  expect((a1.content as { search_state?: string }).search_state).toBe("failed");
  expect(calls).toBe(1);

  // Without `again`, the cached refusal is returned and the op is not called again.
  refuse = false;
  const a2 = (await jobs.view("clinic", jobAsk.parse(baseAsk))) as JobAnswer;
  expect((a2.content as { search_state?: string }).search_state).toBe("failed");
  expect(calls).toBe(1);

  // With explicit `again: true`, the cached refusal is bypassed and the fresh ok result comes back.
  const a3 = (await jobs.view("clinic", jobAsk.parse({ ...baseAsk, again: true }))) as JobAnswer;
  expect((a3.content as { search_state?: string }).search_state).toBe("ok");
  expect(calls).toBe(2);
});
