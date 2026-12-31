/**
 * Order K8 service tests for `beside` on JobKind / JobAnswer:
 * - parsed with `besideShape`, returned in `jobAnswer.beside`, never in `digest`, `base`, `saw`, or `press`
 * - also returned while `reading` when it can be made
 * - 16,000-byte canonical JSON bound; over it `beside` is omitted and `code` is `beside_too_long` only when nothing else stands there
 * - `screen_only` (R81) when a fact in `beside` is screen-only
 * - printer state change between look and press leaves `digest` and `press` identical and press is accepted
 */
import { afterEach, expect, test } from "bun:test";
import { join } from "node:path";
import { z } from "zod";
import { canonical } from "../../contract/canonical.ts";
import { PUPILS, TODAY } from "../../contract/invented/class.ts";
import { timeAt } from "../../contract/invented/day.ts";
import { job, type Call, type JobKind } from "../../contract/job/kind.ts";
import { show, text } from "../../contract/job/parts.ts";
import { JOBS } from "../../contract/job/registry.ts";
import { scratch, sweep } from "../../contract/job/scratch.ts";
import { BOUNDS, jobAsk, jobAnswer } from "../../contract/messages/api.ts";
import { press as pressSchema } from "../../contract/messages/press.ts";
import type { Outcome } from "../../contract/ops/table.ts";
import { Jobs, type OpAnswers } from "../jobs.ts";
import { House, memory, until } from "./house.ts";

const houses: House[] = [];
afterEach(async () => {
  for (const h of houses.splice(0)) await h.close();
  sweep();
});

const printerShape = z.object({ name: z.string(), state: z.enum(["ready", "busy", "away"]), ink: z.number().optional() });
const printBesideShape = z.object({
  printers: z.array(printerShape),
  last_printer: z.string(),
});

function swapJob(id: JobKind["id"], replacement: JobKind): () => void {
  const all = JOBS as JobKind[];
  const idx = all.findIndex((j) => j.id === id);
  const was = all[idx]!;
  all[idx] = replacement;
  return () => { all[idx] = was; };
}

test("K8.1 beside is parsed by besideShape, returned on jobAnswer, and never enters digest, base, saw, or press", async () => {
  const k = job<
    { student: string; day: string },
    { printers: { name: string; state: "ready" | "busy" | "away"; ink?: number | undefined }[]; last_printer: string },
    Record<string, never>,
    { file: string }
  >({
    id: "marks",
    input: z.object({ student: z.string(), day: z.string() }),
    facts: z.object({ printers: z.array(printerShape), last_printer: z.string() }),
    edits: z.object({}),
    reads: () => [],
    derive: (i) => ({ subject: i.student, student: i.student, thing: "t-k8", day: i.day, recipient: "printer:bench", content: { file: "a.pdf" }, base: "", stops: [], decisions: [], sittings: [] }),
    beside: (_d, f) => ({ printers: f.printers, last_printer: f.last_printer, ignored_extra: "drop_me" }),
    besideShape: printBesideShape,
    effects: [],
    view: (_d, size) => show(size, "marks", [text("sheets", "1")], []),
    press: (_i, d) => ({ do: "request_effect", kind: "print", subject: d.subject, thing: d.thing, day: d.day, recipient: d.recipient, papers: [], content: d.content, base: d.base, sheets_total: 1, sees: [] }),
    fixtures: {} as never,
  });
  const restore = swapJob("marks", k);
  const behind = memory(() => new Date(`${TODAY}T09:00:00Z`));
  try {
    const ops: OpAnswers = {
      ask: async () => null,
      others: async () => ({ printers: [{ name: "bench", state: "ready", ink: 80 }], last_printer: "bench" }),
    };
    const jobs = new Jobs({ store: behind.store, ops, now: Date.now, dir: join(scratch("k8-1"), "views") });
    const ans = jobAnswer.parse(await jobs.view("marks", jobAsk.parse({ input: { student: PUPILS.vega.key, day: TODAY }, edits: {}, size: "pc" })));
    expect(ans.code).toBeUndefined();
    expect(ans.beside).toEqual({ printers: [{ name: "bench", state: "ready", ink: 80 }], last_printer: "bench" });
    expect(JSON.stringify(ans.press)).not.toContain("last_printer");
    expect(JSON.stringify(ans.press)).not.toContain("ink");
    expect(JSON.stringify(ans.saw)).not.toContain("bench");
    expect(ans.base).toBe("");
  } finally {
    restore();
    behind.end();
  }
});

test("K8.1 beside is also returned while answer is reading when it can be made", async () => {
  const gate = Promise.withResolvers<void>();
  const k = job<
    Record<string, never>,
    { printers: { name: string; state: "ready" | "busy" | "away" }[]; remote?: unknown },
    Record<string, never>,
    Record<string, never>
  >({
    id: "marks",
    input: z.strictObject({}),
    facts: z.object({ printers: z.array(printerShape).default([{ name: "hall", state: "ready" }]), remote: z.unknown().optional() }),
    edits: z.strictObject({}),
    reads: () => [{ name: "remote", from: "op", call: { op: "read.student", input: { student: "1" } } }],
    derive: () => ({ subject: "class:one", thing: "", day: TODAY, recipient: "", content: {}, base: "", stops: [], decisions: [], sittings: [] }),
    beside: (_d, f) => ({ printers: f.printers, last_printer: "hall" }),
    besideShape: printBesideShape,
    effects: [],
    view: (_d, size) => show(size, "marks", [text("sheets", "1")], []),
    press: () => ({ do: "mark_read", what: "photo", key: "k", sees: [] }),
    fixtures: {} as never,
  });
  const restore = swapJob("marks", k);
  const behind = memory(() => new Date(`${TODAY}T09:00:00Z`));
  try {
    const ops: OpAnswers = {
      ask: async (): Promise<Outcome> => { await gate.promise; return { is: "ok", data: {} }; },
      others: async () => ({}),
    };
    const jobs = new Jobs({ store: behind.store, ops, now: Date.now, dir: join(scratch("k8-reading"), "views") });
    const ans = jobAnswer.parse(await jobs.view("marks", jobAsk.parse({ input: {}, edits: {}, size: "pc" })));
    expect(ans.code).toBe("reading");
    expect(ans.digest).toBe("");
    expect(ans.press).toBeUndefined();
    expect(ans.beside).toEqual({ printers: [{ name: "hall", state: "ready" }], last_printer: "hall" });
    gate.resolve();
  } finally {
    gate.resolve();
    restore();
    behind.end();
  }
});

test("K8.1 beside bound is 16,000 bytes of canonical JSON; over it beside is omitted and code is beside_too_long only when nothing else stands there", async () => {
  const exactPrefixLen = canonical({ pad: "" }).length;
  const exactPad = "a".repeat(BOUNDS.beside - exactPrefixLen);
  const overPad = "a".repeat(BOUNDS.beside - exactPrefixLen + 1);
  const gate = Promise.withResolvers<void>();

  const makeKind = (pad: string, withRead = false): JobKind => job<
    Record<string, never>,
    { remote?: unknown },
    Record<string, never>,
    Record<string, never>
  >({
    id: "marks",
    input: z.strictObject({}),
    facts: z.object({ remote: z.unknown().optional() }),
    edits: z.strictObject({}),
    reads: () => (withRead ? [{ name: "remote", from: "op", call: { op: "read.student", input: { student: "1" } } }] : []),
    derive: () => ({ subject: "class:one", thing: "", day: TODAY, recipient: "", content: {}, base: "", stops: [], decisions: [], sittings: [] }),
    beside: () => ({ pad }),
    besideShape: z.object({ pad: z.string() }),
    effects: [],
    view: (_d, size) => show(size, "marks", [text("sheets", "1")], []),
    press: () => ({ do: "mark_read", what: "photo", key: "k", sees: [] }),
    fixtures: {} as never,
  });

  const behind = memory(() => new Date(`${TODAY}T09:00:00Z`));
  const ops: OpAnswers = { ask: async () => { await gate.promise; return { is: "ok", data: {} }; }, others: async () => ({}) };
  const jobs = new Jobs({ store: behind.store, ops, now: Date.now, dir: join(scratch("k8-bound"), "views") });
  try {
    let restore = swapJob("marks", makeKind(exactPad));
    try {
      const exact = jobAnswer.parse(await jobs.view("marks", jobAsk.parse({ input: {}, edits: {}, size: "pc" })));
      expect(exact.code).toBeUndefined();
      expect(canonical(exact.beside).length).toBe(BOUNDS.beside);
    } finally { restore(); }

    restore = swapJob("marks", makeKind(overPad));
    try {
      const over = jobAnswer.parse(await jobs.view("marks", jobAsk.parse({ input: {}, edits: {}, size: "pc" })));
      expect(over.beside).toBeUndefined();
      expect(over.code).toBe("beside_too_long");
    } finally { restore(); }

    restore = swapJob("marks", makeKind(overPad, true));
    try {
      const overReading = jobAnswer.parse(await jobs.view("marks", jobAsk.parse({ input: {}, edits: {}, size: "pc" })));
      expect(overReading.beside).toBeUndefined();
      expect(overReading.code).toBe("reading");
    } finally { restore(); }
  } finally {
    gate.resolve();
    behind.end();
  }
});

test("K8.1 screen_only is true when beside carries a fact from a screen-only op (R81), and kept view omits it", async () => {
  const k = job<
    Record<string, never>,
    { answers: { items: string[] } },
    Record<string, never>,
    Record<string, never>
  >({
    id: "marks",
    input: z.strictObject({}),
    facts: z.object({ answers: z.object({ items: z.array(z.string()) }) }),
    edits: z.strictObject({}),
    reads: () => [{ name: "answers", from: "op", call: { op: "item.answers", input: { items: ["1"] } } }],
    derive: () => ({ subject: "class:one", thing: "t-sec", day: TODAY, recipient: "printer:bench", content: {}, base: "", stops: [], decisions: [], sittings: [] }),
    beside: (_d, f) => ({ answers: f.answers.items }),
    besideShape: z.object({ answers: z.array(z.string()) }),
    effects: [],
    view: (_d, size) => show(size, "marks", [text("answers", "1")], []),
    press: (_i, d) => ({ do: "request_effect", kind: "print", subject: d.subject, thing: d.thing, day: d.day, recipient: d.recipient, papers: [], content: d.content, base: d.base, sheets_total: 1, sees: [] }),
    fixtures: {} as never,
  });
  const restore = swapJob("marks", k);
  const behind = memory(() => new Date(`${TODAY}T09:00:00Z`));
  try {
    const ops: OpAnswers = {
      ask: async (c: Call): Promise<Outcome> => ({ is: "ok", data: c.op === "item.answers" ? { items: ["secret-42"] } : {} }),
      others: async () => ({}),
    };
    const jobs = new Jobs({ store: behind.store, ops, now: Date.now, dir: join(scratch("k8-r81"), "views") });
    const ans = jobAnswer.parse(await jobs.view("marks", jobAsk.parse({ input: {}, edits: {}, size: "pc" })));
    expect(ans.screen_only).toBe(true);
    expect(ans.beside).toEqual({ answers: ["secret-42"] });
    const kept = jobs.views.find({ ...ans.press, device: "pc" } as never);
    expect(kept).not.toBeNull();
    expect(JSON.stringify(kept?.facts)).not.toContain("secret-42");
  } finally {
    restore();
    behind.end();
  }
});

test("K8.1 changing printer state between look and press leaves digest and press identical and the press is accepted", async () => {
  const realPrint = JOBS.find((j) => j.id === "print")!;
  const wrapped: JobKind = {
    ...realPrint,
    beside: (_d, f) => {
      const ff = f as { printers: unknown[]; found: unknown[] };
      return { printers: ff.printers, found: ff.found, last_printer: "bench" };
    },
    besideShape: z.object({ printers: z.array(z.unknown()), found: z.array(z.unknown()), last_printer: z.string() }),
  };
  const restore = swapJob("print", wrapped);
  try {
    let printerState: "ready" | "busy" = "ready";
    const h = new House();
    houses.push(h);
    const ops: OpAnswers = {
      ask: async () => null,
      others: async () => ({
        files: [{ name: "clinic.pdf", sha256: "7".repeat(64), pages: 2, role: "student" }],
        printers: [{ name: "bench", state: printerState }],
        found: [],
      }),
    };
    await h.open({ ops, draft: undefined, there: undefined });
    // Open the print gate so the store accepts the request_effect press.
    await h.press(pressSchema.parse({ do: "name_first", tap: "tap-k8-nf", at: timeAt(0), device: "pc", saw: {}, kind: "print", subject: PUPILS.vega.key }));

    const ask = { input: { subject: PUPILS.vega.key, student: PUPILS.vega.key, day: TODAY, thing: "c-k8" }, edits: { printer: "bench", copies: 1, sides: "two-sided-long-edge", color: "color" }, size: "pc" as const };
    const first = jobAnswer.parse(await (await h.ask("/api/job/print", { body: ask })).json());
    expect(first.code).toBeUndefined();
    expect(first.beside).toMatchObject({ printers: [{ name: "bench", state: "ready" }], last_printer: "bench" });

    // Printer state changes before the press is sent.
    printerState = "busy";
    const second = jobAnswer.parse(await (await h.ask("/api/job/print", { body: { ...ask, again: true } })).json());
    expect(second.code).toBeUndefined();
    expect(second.beside).toMatchObject({ printers: [{ name: "bench", state: "busy" }], last_printer: "bench" });
    expect(second.digest).toBe(first.digest);
    expect(second.press).toEqual(first.press);

    // Re-deriving the draft still matches, and the original press is accepted by the store.
    const drawnNow = await h.service.jobs.draft(pressSchema.parse({ ...first.press, pages_shown: first.view.pages.length, saw: first.saw, tap: "tap-k8-print", at: timeAt(2), device: "pc" }));
    expect(drawnNow?.digest).toBe(first.digest);
    const res = await h.press(pressSchema.parse({ ...first.press, pages_shown: first.view.pages.length, saw: first.saw, tap: "tap-k8-print", at: timeAt(2), device: "pc" }));
    expect(res).toMatchObject({ is: "kept" });
    await until("effect stands", async () => (await h.behind.store.any("effect")) === true);
  } finally {
    restore();
  }
});
