/**
 * Tests for the print tool (R38 to R44, R90, R92 of jobs.md) and the 366 review fix for two-sided rest splitting.
 * Every expected value comes from the rule in jobs.md / contract.md.
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { itemKey, PUPILS, SITTINGS, TEACHER, TODAY } from "../../../contract/invented/class.ts";
import { timeAt } from "../../../contract/invented/day.ts";
import { seed } from "../../../contract/invented/play.ts";
import { draftOf } from "../../../contract/job/drawn.ts";
import { besideOf, type JobKind } from "../../../contract/job/kind.ts";
import printKind, { restOf, restPageCount, restPlan } from "../../../contract/job/kinds/print.ts";
import { effectKey, paperKey, storeRef } from "../../../contract/keys.ts";
import { V7_PATH } from "../../../contract/schema/build.ts";
import type { BoardRow } from "../../../contract/schema/functions.ts";
import { MemoryStore } from "../../../contract/store/memory.ts";
import { blankPdf } from "../../../runner/others.ts";
import { Both, SAID } from "../../../runner/tests/both.ts";
import { Jobs, type OpAnswers } from "../../../service/jobs.ts";
import type { Store as ServiceStore } from "../../../service/store.ts";
import { model } from "../../jobs/model/print.ts";
import { tagOf } from "../../views/lane.ts";
import printFace from "../../jobs/print.ts";
import { all, bench, text, until, wait, type Bench, type Tool } from "./open.ts";

const MIRA = PUPILS.mira.key;
const VEGA = PUPILS.vega.key;
const PAPER_A = "c-invented-print-a";
const PAPER_B = "c-invented-print-b";
const SHA_A = "1".repeat(64);
const SHA_B = "2".repeat(64);
const SHA_C = "3".repeat(64);

const paperRow = (key: string, student = MIRA, day = TODAY, state = "chosen"): BoardRow => ({
  part: "paper", student, key, revision: "rev-paper-1", about: "", label: "Clinic A",
  state, kind: "similar_items", day, n: 4, text: "", early: 0, copied: 0, was: "",
});

const effectRow = (key: string, student: string, thing: string, state: string, label = "", n = 5, day = TODAY): BoardRow => ({
  part: "effect", student, key, revision: "rev-eff-1", about: thing, label,
  state, kind: "print", day, n, text: "", early: 0, copied: 0, was: "",
});

function seededMemory(): MemoryStore {
  const s = new MemoryStore(JSON.parse(readFileSync(V7_PATH, "utf8")));
  seed(s);
  return s;
}

function asServiceStore(mem: MemoryStore): ServiceStore {
  return {
    get: async (type: string, key: string) => mem.get(type, key),
    fn: async (name: string, args: Record<string, unknown>) => mem.fn(name, args),
    naming: async () => [],
  } as unknown as ServiceStore;
}

async function openPrint(o: {
  size?: "pc" | "phone";
  subject?: string;
  input?: Record<string, unknown>;
  gate?: "locked" | "first" | "open";
  facts?: Record<string, unknown>;
  edits?: Record<string, unknown>;
} = {}): Promise<Bench & { t: Tool }> {
  const subject = o.subject ?? MIRA;
  const input = o.input ?? { subject, student: subject, day: TODAY, thing: PAPER_A, paper: PAPER_A };
  const b = await bench({ faces: [printFace], kinds: [printKind as JobKind], ...(o.size ? { size: o.size } : {}) });
  if ((o.gate ?? "open") !== "locked") b.page.jobs.open("print", o.gate ?? "open", subject);
  if (o.facts) {
    const origJob = b.page.job.bind(b.page);
    b.page.job = async (kind, ask) => {
      if (kind !== "print") return origJob(kind, ask);
      const answer = b.page.jobs.draw(kind, ask ?? { input: {}, edits: {}, size: "pc" }, { facts: o.facts! });
      return { view: answer.view, example: false, answer };
    };
  }
  await wait();
  const t = await b.tool(subject, input);
  if (o.edits) { t.job.set(o.edits); await until(() => t.job.ready); }
  return { ...b, t };
}

describe("366 review fix: two-sided rest splitting starts each range on a new sheet", () => {
  test("restPlan puts a blank back after an odd-page range before the next range on two-sided", () => {
    const parts = restPlan(
      { files: [{ name: "a.pdf", sha256: SHA_A, pages: 3 }, { name: "b.pdf", sha256: SHA_B, pages: 2 }], sides: "two-sided-long-edge", copies: 1 },
      1,
    );
    expect(parts).toEqual([
      { name: "a.pdf", from: 3, to: 3, blankAfter: true },
      { name: "b.pdf", from: 1, to: 2, blankAfter: false },
    ]);
    // 1 page + 1 blank back + 2 pages = 4 pages = 2 sheets (never putting b p.1 on back of a p.3).
    expect(restPageCount(parts, "two-sided-long-edge")).toBe(4);
    expect(Math.ceil(restPageCount(parts, "two-sided-long-edge") / 2)).toBe(2);
  });

  test("restPlan does not insert blank backs for one-sided prints or even ranges or the final range", () => {
    const oneSided = restPlan(
      { files: [{ name: "a.pdf", sha256: SHA_A, pages: 3 }, { name: "b.pdf", sha256: SHA_B, pages: 2 }], sides: "one-sided", copies: 1 },
      2,
    );
    expect(oneSided).toEqual([
      { name: "a.pdf", from: 3, to: 3, blankAfter: false },
      { name: "b.pdf", from: 1, to: 2, blankAfter: false },
    ]);
    expect(restPageCount(oneSided, "one-sided")).toBe(3);

    const twoCopies = restOf(
      { files: [{ name: "a.pdf", sha256: SHA_A, pages: 8 }, { name: "b.pdf", sha256: SHA_B, pages: 3 }], sides: "two-sided-long-edge", copies: 2 },
      7,
    );
    expect(twoCopies).toEqual([{ name: "a.pdf", from: 3, to: 8 }, { name: "b.pdf", from: 1, to: 3 }]);
    expect(restPageCount(twoCopies, "two-sided-long-edge")).toBe(9);
  });

  test("print derive rest_of accepts exact padded page count and refuses unpadded count", () => {
    const beforeContent = {
      files: [{ name: "a.pdf", sha256: SHA_A, pages: 3 }, { name: "b.pdf", sha256: SHA_B, pages: 2 }],
      sheets: 3, sides: "two-sided-long-edge", color: "color", copies: 1,
    };
    const factsBase = {
      printers: [{ name: "bench", state: "ready" as const }],
      found: [],
      before: { key: "e-old", revision: "r1", props: { content: JSON.stringify(beforeContent), sheets_out: 1, state: "refused" } },
    };
    const input = { subject: MIRA, student: MIRA, day: TODAY, thing: PAPER_A, paper: PAPER_A, rest_of: "e-old" };
    const edits = printKind.edits.parse({ printer: "bench" });
    // Unpadded 3 pages would put b.pdf page 1 on the back of a.pdf page 3 -> refused.
    const unpadded = draftOf(printKind as JobKind, input, { ...factsBase, files: [{ name: "rest.pdf", sha256: SHA_C, pages: 3, role: "student" }] }, edits);
    expect(unpadded.stops).toContain("pages_differ");
    // Padded 4 pages (a p.3 + blank + b p.1-2) -> accepted, 2 sheets.
    const padded = draftOf(printKind as JobKind, input, { ...factsBase, files: [{ name: "rest.pdf", sha256: SHA_C, pages: 4, role: "student" }] }, edits);
    expect(padded.stops).toEqual([]);
    expect((padded.content as { sheets: number }).sheets).toBe(2);
  });

  test("blankPdf returns a minimal valid 1-page PDF with matching xref offsets", () => {
    const pdf = blankPdf(595, 842);
    expect(pdf.startsWith("%PDF-1.4\n")).toBe(true);
    expect(pdf).toContain("/Type /Page");
    expect(pdf).toContain("/MediaBox [0 0 595 842]");
    expect(pdf).toContain("%%EOF");
    const xrefIdx = pdf.indexOf("xref\n");
    expect(xrefIdx).toBeGreaterThan(0);
    expect(pdf).toContain(`startxref\n${xrefIdx}\n`);
  });
});

describe("Q38 glance: first page, totals for all copies, no raw codes or enums, two equal names stay two files", () => {
  test("Q38 shows first page preview, paper name, pages and sheets counting every copy, printer name only, and preserves two same-name files", async () => {
    const b = await openPrint({
      facts: {
        files: [
          { name: "sheet.pdf", sha256: SHA_A, pages: 3, role: "student", title: "Prime clinic" },
          { name: "sheet.pdf", sha256: SHA_B, pages: 2, role: "student", title: "Divisor clinic" },
        ],
        printers: [{ name: "bench", state: "ready", color: true, twoSided: true }],
        found: [{ id: "p-0a1b2c3d", name: "Hall printer", state: "ready", color: true, twoSided: true }],
      },
      edits: { printer: "p-0a1b2c3d", copies: 2 },
    });
    const m = model(b.t.job);
    expect(m.files).toHaveLength(2);
    expect(m.files[0]!.previewUrl).toBe(b.page.page(SHA_A, 1));
    expect(m.files[1]!.previewUrl).toBe(b.page.page(SHA_B, 1));
    expect(m.files[0]!.title).toBe("Prime clinic");
    expect(m.files[1]!.title).toBe("Divisor clinic");
    // 2 copies of (3 + 2) pages = 10 pages; 2 copies of (ceil(3/2) + ceil(2/2)) = 2 * 3 = 6 sheets.
    expect(m.totalPages).toBe(10);
    expect(m.totalSheets).toBe(6);
    expect(m.printerName).toBe("Hall printer");
    const says = b.t.says();
    expect(says).toContain("Prime clinic");
    expect(says).toContain("Divisor clinic");
    expect(says).toContain("Hall printer");
    expect(says).not.toContain("printer:");
    expect(says).not.toContain("p-0a1b2c3d");
    expect(says).not.toContain("two-sided-long-edge");
    expect(says).not.toContain("monochrome");
    b.desk.close();
  });

  test("Q38 says unknown instead of 0 when file count or ink percent is unknown", async () => {
    const b = await openPrint({
      facts: {
        files: [],
        printers: [{ name: "bench", state: "ready", ink: [{ name: "Black" }] }],
        found: [],
      },
    });
    const m = model(b.t.job);
    expect(m.totalPages).toBeNull();
    expect(m.totalSheets).toBeNull();
    expect(m.printerCard?.ink[0]?.percent).toBeNull();
    const says = b.t.says();
    expect(says.toLowerCase()).toContain("not known");
    expect(says).not.toContain("0%");
    b.desk.close();
  });
});

describe("Q39 defaults: color, two-sided long edge, 1 copy, last confirmed print's printer if it answers", () => {
  test("Q39 starts in colour, two-sided on the long edge, one copy, picking last_print printer with printer: prefix stripped", async () => {
    const b = await openPrint({
      facts: {
        files: [{ name: "clinic.pdf", sha256: SHA_A, pages: 5, role: "student", title: "Clinic 5" }],
        printers: [{ name: "bench", state: "ready", color: true, twoSided: true }],
        found: [{ id: "p-0a1b2c3d", name: "Hall", state: "ready", color: true, twoSided: true }],
        last_print: [{ key: "e-last", day: TODAY, recipient: "printer:p-0a1b2c3d", content: "{}", settled_at: "2027-01-11T08:00:00Z" }],
        printers_used: [{ printer: "printer:p-0a1b2c3d" }],
      },
    });
    const m = model(b.t.job);
    expect(m.color).toBe("color");
    expect(m.sides).toBe("two-sided-long-edge");
    expect(m.copies).toBe(1);
    expect(m.printerId).toBe("p-0a1b2c3d");
    expect(m.printerName).toBe("Hall");
    expect(b.t.job.answer?.content["sheets"]).toBe(3);
    b.desk.close();
  });

  test("Q39 falls back to an answering printer when the last confirmed printer is away", async () => {
    const b = await openPrint({
      facts: {
        files: [{ name: "clinic.pdf", sha256: SHA_A, pages: 2, role: "student" }],
        printers: [{ name: "bench", state: "ready", color: true, twoSided: true }],
        found: [{ id: "p-0a1b2c3d", name: "Hall", state: "away" }],
        last_print: [{ key: "e-last", day: TODAY, recipient: "printer:p-0a1b2c3d", content: "{}", settled_at: "2027-01-11T08:00:00Z" }],
      },
    });
    const m = model(b.t.job);
    expect(m.printerId).toBe("bench");
    expect(b.t.job.answer?.code).toBeUndefined();
    b.desk.close();
  });
});

describe("Q40 printer card: capabilities crossed out, never changed silently, test sheet offered when unused", () => {
  test("Q40 monochrome-only printer crosses out colour, says black and white instead, blocks silent print, and switches on press", async () => {
    const b = await openPrint({
      facts: {
        files: [{ name: "clinic.pdf", sha256: SHA_A, pages: 4, role: "student", title: "Clinic 4" }],
        printers: [{ name: "bench", state: "ready", color: false, twoSided: true, ink: [{ name: "Black", percent: 70 }], whyNot: undefined }],
        found: [],
        printers_used: [{ printer: "printer:bench" }],
      },
    });
    b.t.look();
    const m1 = model(b.t.job);
    expect(m1.crossed.some((c) => c.what === "color")).toBe(true);
    expect(b.t.job.answer?.content["color"]).toBe("color"); // NEVER changed silently
    expect(b.t.says()).toContain("Black and white instead");
    expect(b.t.off("does:print_n_sheets")).toBeDefined();

    // He presses the explicit change key; now print is allowed in monochrome.
    expect(b.t.press("use:monochrome")).toBe("");
    await until(() => b.t.job.ready && b.t.job.answer?.content["color"] === "monochrome");
    b.t.look();
    expect(b.t.off("does:print_n_sheets")).toBeUndefined();
    b.desk.close();
  });

  test("Q40 one-sided-only printer crosses out two-sided and never silently changes sides", async () => {
    const b = await openPrint({
      facts: {
        files: [{ name: "clinic.pdf", sha256: SHA_A, pages: 3, role: "student" }],
        printers: [{ name: "bench", state: "ready", color: true, twoSided: false }],
        found: [],
        printers_used: [{ printer: "printer:bench" }],
      },
    });
    b.t.look();
    const m1 = model(b.t.job);
    expect(m1.crossed.some((c) => c.what === "sides")).toBe(true);
    expect(b.t.job.answer?.content["sides"]).toBe("two-sided-long-edge");
    expect(b.t.off("does:print_n_sheets")).toBeDefined();

    expect(b.t.press("use:one-sided")).toBe("");
    await until(() => b.t.job.ready && b.t.job.answer?.content["sides"] === "one-sided");
    expect(b.t.job.answer?.content["sheets"]).toBe(3);
    b.desk.close();
  });

  test("Q40 printer not used before offers a test sheet first", async () => {
    const b = await openPrint({
      facts: {
        files: [{ name: "clinic.pdf", sha256: SHA_A, pages: 2, role: "student" }],
        printers: [{ name: "bench", state: "ready", color: true, twoSided: true }],
        found: [],
        printers_used: [{ printer: "printer:other" }],
      },
    });
    const m = model(b.t.job);
    expect(m.unusedPrinter).toBe(true);
    expect(b.t.says()).toContain("test sheet");
    b.desk.close();
  });
});

describe("Q41 one press with real sheet count, 3 presses for another printer + monochrome, no accidental second print", () => {
  test("Q41 main button says 'Print 5 sheets' and runs print in 1 press", async () => {
    const b = await openPrint({
      facts: {
        files: [{ name: "clinic.pdf", sha256: SHA_A, pages: 9, role: "student", title: "Clinic 9" }],
        printers: [{ name: "bench", state: "ready", color: true, twoSided: true }],
        found: [],
        printers_used: [{ printer: "printer:bench" }],
      },
    });
    b.t.look();
    expect(b.t.says()).toContain("Print 5 sheets");
    expect(b.t.press("does:print_n_sheets")).toBe("");
    await until(() => b.sent.length === 1);
    expect(b.sent[0]).toMatchObject({ do: "request_effect", kind: "print", sheets_total: 5, content: { sheets: 5, color: "color", sides: "two-sided-long-edge", copies: 1 } });
    // Second press while open never starts another print by itself.
    expect(b.t.press("does:print_n_sheets")).not.toBe("");
    expect(b.sent).toHaveLength(1);
    b.desk.close();
  });

  test("Q41 choosing another printer and black and white takes 3 presses", async () => {
    const b = await openPrint({
      facts: {
        files: [{ name: "clinic.pdf", sha256: SHA_A, pages: 4, role: "student" }],
        printers: [{ name: "bench", state: "ready", color: true, twoSided: true }],
        found: [{ id: "p-0a1b2c3d", name: "Hall", state: "ready", color: true, twoSided: true }],
        printers_used: [{ printer: "printer:bench" }],
      },
    });
    b.t.look();
    expect(b.t.press("printer:p-0a1b2c3d")).toBe("");
    await until(() => b.t.job.ready && b.t.job.answer?.recipient === "printer:p-0a1b2c3d");
    expect(b.t.press("color:monochrome")).toBe("");
    await until(() => b.t.job.ready && b.t.job.answer?.content["color"] === "monochrome");
    b.t.look();
    expect(b.t.press("does:print_n_sheets")).toBe("");
    await until(() => b.sent.length === 1);
    expect(b.sent[0]).toMatchObject({ do: "request_effect", recipient: "printer:p-0a1b2c3d", content: { color: "monochrome", printer: "Hall" } });
    b.desk.close();
  });
});

describe("Q42 not certain, stop printer first, counting, and print the rest", () => {
  test("Q42 foot walks still_printing -> stop_printer -> I did that -> sheets -> short count -> Print the rest", async () => {
    const b = await openPrint({
      facts: {
        files: [{ name: "clinic.pdf", sha256: SHA_A, pages: 9, role: "student", title: "Clinic 9" }],
        printers: [{ name: "bench", state: "ready", color: true, twoSided: true }],
        found: [],
      },
    });
    b.t.look();
    expect(b.t.press("does:print_n_sheets")).toBe("");
    await until(() => b.t.job.line !== undefined);
    const eff = b.t.job.line!.effect;

    b.page.jobs.step(eff, { state: "uncertain", code: "still_printing", ask: "nothing" });
    await until(() => b.t.stand().is === "uncertain");
    expect(b.t.says()).toContain("Still printing");

    b.page.jobs.step(eff, { state: "uncertain", code: "printer_may_still_print", ask: "sheets", stop_printer_first: true });
    await until(() => b.t.stand().is === "stop_printer");
    expect(b.t.press("stand:i_did_that")).toBe("");
    await until(() => b.t.stand().is === "sheets");
    expect(b.t.says()).toContain("None came out");

    expect(b.t.press("stand:sheets:3")).toBe("");
    await until(() => b.t.stand().is === "refused");
    const mShort = model(b.t.job);
    expect(mShort.short?.sheetsOut).toBe(3);
    expect(mShort.short?.sheetsTotal).toBe(5);
    expect(b.t.says()).toContain("Print the rest");
    // K8: one key, that of the foot; and nothing that prints all five again lies beside it.
    expect(b.t.off("stand:rest")).toBeUndefined();
    expect(b.t.off("print:rest")).toBe("not there");
    expect(b.t.off("does:print_n_sheets")).toBe("not there");
    expect(b.t.says()).toContain("Only 3 of 5 came out");
    expect(b.t.says()).not.toContain("Not sent");
    b.desk.close();
  });

  test("Q42 earlier unclear prints are shown with count controls and sent in came_out", async () => {
    const b = await openPrint({
      facts: {
        files: [{ name: "clinic.pdf", sha256: SHA_A, pages: 4, role: "student" }],
        printers: [{ name: "bench", state: "ready", color: true, twoSided: true }],
        found: [],
      },
    });
    const eff = effectKey("tap-old-unclear");
    b.page.jobs.lines.set(eff, {
      effect: eff, kind: "print", job: "print", subject: MIRA, thing: PAPER_A, day: TODAY,
      state: "refused", code: "print_earlier_unclear", cancel_s: 0, ahead: 0, ask: "nothing",
      sheets_total: 2, stop_printer_first: false, printer: "bench",
      earlier: [{ print: "abababababab-1-0f3c", sheets: 2, what: "Clinic of Monday", printer: "Hall" }],
    });
    b.page.jobs.tellBeside();
    b.desk.hear({ is: "effect", seq: 9, line: b.page.jobs.lines.get(eff)! }, 1);
    await wait();
    // K8: the foot asks, by what he knows of that print, never by its name in the store.
    expect(b.t.says()).toContain("Clinic of Monday");
    expect(b.t.says()).not.toContain("abababababab-1-0f3c");
    expect(b.t.press("stand:earlier:abababababab-1-0f3c:1")).toBe("");
    await until(() => b.t.job.ready && Array.isArray(b.t.job.answer?.content["came_out"]));
    expect(b.t.job.answer?.content["came_out"]).toEqual([{ print: "abababababab-1-0f3c", sheets: 1 }]);
    // What he approves with it stands on the machine.
    expect(b.t.says()).toContain("1 came out of the earlier print");
    b.desk.close();
  });
});

describe("The face: before the machine what comes, in front of it what came", () => {
  const FACTS = {
    files: [{ name: "clinic.pdf", sha256: SHA_A, pages: 9, role: "student", title: "Clinic 9" }],
    printers: [{ name: "bench", state: "ready", color: true, twoSided: true }], found: [{ id: "p-0a1b2c3d", name: "Hall", state: "ready", color: true, twoSided: true }],
    last_print: [{ key: "e-last", day: TODAY, recipient: "printer:bench", content: "{}", settled_at: "2027-01-11T08:00:00Z" }], printers_used: [{ printer: "printer:bench" }, { printer: "printer:p-0a1b2c3d" }],
  };
  const finish = async (b: Bench & { t: Tool }, to: Record<string, unknown>): Promise<string> => {
    b.t.look(); expect(b.t.press("does:print_n_sheets")).toBe(""); await until(() => b.t.job.line !== undefined);
    const eff = b.t.job.line!.effect; b.page.jobs.step(eff, to); await until(() => b.t.job.line?.state === to["state"]); return eff;
  };

  test("a print that has come out is never printed again by the main key: not after it, not after its line is closed, only after he has asked for another", async () => {
    const b = await openPrint({ facts: FACTS });
    await finish(b, { state: "confirmed" });
    expect(model(b.t.job).stage).toBe("out");
    expect(b.t.off("does:print_n_sheets")).toBe("not there");
    expect(b.t.press("stand:close")).toBe("");
    await until(() => b.t.job.line === undefined && b.t.job.ready);
    expect(b.t.off("does:print_n_sheets")).toBe("not there");
    expect(b.t.says()).toContain("This paper is there already");
    expect(b.sent.filter((p) => p.do === "request_effect")).toHaveLength(1);

    expect(b.t.press("print:again")).toBe("");
    // The service draws it anew: it is that draft, with "once more" in it, that he approves.
    await until(() => b.t.job.ready && b.t.job.answer?.code === undefined);
    sight(b);
    expect(b.t.off("does:print_n_sheets")).toBeUndefined();
    expect(b.t.says()).toContain("5 came out already: this is once more");
    expect(b.t.press("print:never-mind")).toBe("");
    expect(b.t.off("does:print_n_sheets")).toBe("not there");
    b.desk.close();
  });

  test("the paper of another print of the same pupil and day is not taken for this one", async () => {
    const b = await openPrint({ facts: FACTS });
    await finish(b, { state: "confirmed" });
    const other = await b.tool(MIRA, { subject: MIRA, student: MIRA, day: TODAY, thing: PAPER_B, paper: PAPER_B });
    other.look();
    expect(other.off("does:print_n_sheets")).toBeUndefined();
    b.desk.close();
  });

  test("the rest goes out as the short print did: its sides, its colour, its printer", async () => {
    const b = await openPrint({ facts: FACTS, edits: { printer: "p-0a1b2c3d", color: "monochrome", sides: "one-sided" } });
    const eff = await finish(b, { state: "refused", code: "sheets_missing", sheets_out: 4 });
    expect(model(b.t.job).short).toMatchObject({ sheetsOut: 4, sheetsTotal: 9, left: 5, previewUrl: b.page.page(SHA_A, 5) });
    expect(b.t.press("stand:rest")).toBe("");
    const sheet = (): Tool["job"] => (b.desk.sheet as { job: Tool["job"] }).job;
    await until(() => sheet().input["rest_of"] === eff && Object.keys(sheet().edits).length > 0 && sheet().ready);
    expect(sheet().edits).toEqual({ printer: "p-0a1b2c3d", color: "monochrome", sides: "one-sided" });
    expect(sheet().answer?.recipient).toBe("printer:p-0a1b2c3d");
    b.desk.close();
  });

  test("the usual print carries no slip; what is not usual is said on the machine and beside the button, with one press back", async () => {
    const b = await openPrint({ facts: FACTS });
    b.t.look();
    expect(model(b.t.job).unusual).toEqual([]);
    expect(b.t.drawn().some((n) => String(n.props.class ?? "").startsWith("pr-slip"))).toBe(false);
    b.t.job.set({ printer: "p-0a1b2c3d", color: "monochrome" });
    await until(() => b.t.job.ready); b.t.look();
    expect(model(b.t.job).unusual).toEqual(["Black and white", "Last time: bench"]);
    expect(b.t.says()).toContain("Comes out of Hall (Two-sided · Black and white)");
    expect(b.t.press("print:as-usual")).toBe("");
    await until(() => b.t.job.ready && b.t.job.answer?.recipient === "printer:bench");
    expect(model(b.t.job).unusual).toEqual([]);
    b.desk.close();
  });

  test("the last printer does not answer: another is taken, and it is said", async () => {
    const b = await openPrint({ facts: { ...FACTS, found: [{ id: "p-0a1b2c3d", name: "Hall", state: "away" }], last_print: [{ ...FACTS.last_print[0]!, recipient: "printer:p-0a1b2c3d" }] } });
    expect(b.t.job.answer?.recipient).toBe("printer:bench");
    expect(b.t.says()).toContain("Hall of last time does not answer");
    b.desk.close();
  });

  test("no printer answers: he is not sent to choose one that is not there", async () => {
    const b = await openPrint({ facts: { ...FACTS, printers: [{ name: "bench", state: "away" }], found: [] } });
    expect(b.t.says()).toContain("See whether the printer is on");
    expect(b.t.off("print:read-again")).toBeUndefined();
    b.desk.close();
  });

  test("while nobody knows how many came out the picture gives no number of sheets that came", async () => {
    const b = await openPrint({ facts: FACTS });
    await finish(b, { state: "uncertain", code: "still_printing" });
    expect(model(b.t.job)).toMatchObject({ stage: "unsure", out: null });
    expect(b.t.says()).toContain("? / 5 sheets");
    b.desk.close();
  });

  test("an answer sheet wears its band, and in a packet it lies on top", async () => {
    const b = await openPrint({ facts: { ...FACTS, files: [...FACTS.files, { name: "a.pdf", sha256: SHA_B, pages: 1, role: "answer", answers: "known" }] } });
    expect(model(b.t.job).top).toBe(1);
    expect(b.t.drawn().filter((n) => n.props.class === "pr-band")).toHaveLength(1);
    expect(b.t.says()).toContain("ANSWERS");
    b.desk.close();
  });

  test("forty papers with long titles and many printers stay within what the service may bring beside a draft", () => {
    const long = "가".repeat(400), files = Array.from({ length: 40 }, (_, i) => ({ name: `f${i}.pdf`, sha256: SHA_A, pages: 1, role: "student" as const, title: long }));
    const found = Array.from({ length: 30 }, (_, i) => ({ id: `p-${i.toString(16).padStart(8, "0")}`, name: `Printer ${i}`, state: "ready" as const, color: true, twoSided: true, ink: ["Black", "Cyan", "Magenta", "Yellow"].map((name) => ({ name, percent: 50 })) }));
    const input = { subject: MIRA, student: MIRA, day: TODAY, thing: PAPER_A, paper: PAPER_A }, facts = printKind.facts.parse({ files, printers: [{ name: "bench", state: "ready" }], found }), d = draftOf(printKind as JobKind, input, facts as never, printKind.edits.parse({}));
    const b = besideOf(printKind as JobKind, d, facts);
    expect(b.code).toBeUndefined();
    expect((b.beside as { files: unknown[] }).files).toHaveLength(40);
  });
});

/** What stands in sight when nothing has to be scrolled: only what the drawing itself has numbered, never "all of it". */
const sight = (b: { t: Tool }): number[] => { const ns = [...new Set(b.t.drawn().flatMap((n) => (typeof n.props["data-n"] === "number" ? [n.props["data-n"]] : [])))].sort((a, z) => a - z); b.t.job.saw(ns); return ns; };
const blocksOf = (b: { t: Tool }): number[] => b.t.job.shown!.view.pages.flatMap((p) => p.blocks).map((_, i) => i);

describe("Second round: what is seen, what is printed twice, what asks", () => {
  const ALREADY = { key: "e-yesterday", day: "2027-01-10", recipient: "printer:bench", content: JSON.stringify({ sheets: 5 }), settled_at: "2027-01-10T08:03:00Z" };
  const FACTS = {
    files: [{ name: "clinic.pdf", sha256: SHA_A, pages: 9, role: "student", title: "Clinic 9" }],
    printers: [{ name: "bench", state: "ready", color: true, twoSided: true }], found: [{ id: "p-0a1b2c3d", name: "Hall", state: "ready", color: true, twoSided: true }],
    last_print: [{ ...ALREADY }], printers_used: [{ printer: "printer:bench" }, { printer: "printer:p-0a1b2c3d" }],
  };
  const THREE = [{ name: "a.pdf", sha256: SHA_A, pages: 9, role: "student", title: "Clinic 9" }, { name: "b.pdf", sha256: SHA_B, pages: 2, role: "student", title: "Daily basic" }, { name: "c.pdf", sha256: SHA_C, pages: 2, role: "student", title: "Daily advanced" }];
  const INPUT = { subject: MIRA, student: MIRA, day: TODAY, thing: PAPER_A, paper: PAPER_A };
  const print = async (b: Bench & { t: Tool }): Promise<string> => { sight(b); expect(b.t.press("does:print_n_sheets")).toBe(""); await until(() => b.t.job.line !== undefined); return b.t.job.line!.effect; };

  test("every block that he approves is numbered where it is drawn, so the usual print is one press and nothing else", async () => {
    for (const o of [{ facts: FACTS }, { facts: FACTS, size: "phone" as const }, { facts: { ...FACTS, files: THREE } }, { facts: FACTS, edits: { printer: "p-0a1b2c3d", came_out: [{ print: "abababababab-1-0f3c", sheets: 1 }] } }, { facts: { ...FACTS, already: [ALREADY] }, edits: { again: ALREADY.key } }]) {
      const b = await openPrint(o);
      if (o.edits && "again" in o.edits) b.t.job.typed.set("again", ALREADY.key);
      expect(sight(b)).toEqual(blocksOf(b));
      expect(b.t.job.seenWhole).toBe(true);
      if (o.size !== "phone") expect(b.t.off("does:print_n_sheets")).toBeUndefined();
      b.desk.close();
    }
    const b = await openPrint({ facts: FACTS });
    await print(b);
    expect(b.sent.filter((p) => p.do === "request_effect")).toHaveLength(1);
    b.desk.close();
  });

  test("the contract stops a paper that has come out, and lets it go only for one more set of exactly that print", () => {
    const d = (input: object, edits: object, more: object = {}): ReturnType<typeof draftOf> => draftOf(printKind as JobKind, input, printKind.facts.parse({ ...FACTS, already: [ALREADY], ...more }) as never, printKind.edits.parse({ printer: "bench", ...edits }));
    expect(d(INPUT, {}).stops).toEqual(["print.printed_already"]);
    expect(d(INPUT, { again: "e-another" }).stops).toEqual(["print.printed_already"]);
    const once = d(INPUT, { again: ALREADY.key });
    expect(once.stops).toEqual([]);
    // What he approves says that it is one more, and of which.
    expect(once.content).toMatchObject({ again: { print: ALREADY.key, at: ALREADY.settled_at, sheets: 5 } });
    expect(JSON.stringify((printKind as JobKind).view(once as never, "pc"))).toContain("print_once_more");
    expect(d(INPUT, {}, { already: [] }).stops).toEqual([]);
    expect(d(INPUT, { again: "e-another" }, { already: [] }).content).not.toHaveProperty("again");
  });

  test("the rest is bound to the first print, sides and colour, one copy; and it goes out once", () => {
    const old = { files: [{ name: "a.pdf", sha256: SHA_A, pages: 9 }], sheets: 9, sides: "one-sided", color: "monochrome", copies: 1 };
    const d = (settled_at: string, already: object[]): ReturnType<typeof draftOf> => draftOf(printKind as JobKind, { ...INPUT, rest_of: "e-short" }, printKind.facts.parse({ ...FACTS, files: [{ ...FACTS.files[0]!, pages: 5 }], already, before: { key: "e-short", revision: "r", props: { content: JSON.stringify(old), sheets_out: 4, state: "refused", settled_at } } }) as never, printKind.edits.parse({ printer: "bench", sides: "two-sided-long-edge", color: "color", copies: 3 }));
    const rest = d("2027-01-11T08:00:00Z", []);
    expect(rest.stops).toEqual([]);
    expect(rest.content).toMatchObject({ sides: "one-sided", color: "monochrome", copies: 1, sheets: 5 });
    // One set came before the short one: its rest may go. After the rest itself has come: no second time.
    expect(d("2027-01-11T08:00:00Z", [ALREADY]).stops).toEqual([]);
    expect(d("2027-01-10T08:00:00Z", [ALREADY]).stops).toEqual(["print.printed_already"]);
  });

  test("the rest shows the settings of the first as they are, and offers no other", async () => {
    const b = await openPrint({ facts: FACTS, edits: { color: "monochrome", sides: "one-sided" } });
    const eff = await print(b); b.page.jobs.step(eff, { state: "refused", code: "sheets_missing", sheets_out: 4 }); await until(() => b.t.job.line?.state === "refused");
    expect(b.t.press("stand:rest")).toBe("");
    const job = (): Tool["job"] => (b.desk.sheet as { job: Tool["job"] }).job;
    await until(() => job().input["rest_of"] === eff && job().ready);
    const r = { t: await b.tool(MIRA, job().input) };
    expect(r.t.off("color:color")).toBe("not there");
    expect(r.t.off("copies:more")).toBe("not there");
    expect(r.t.says()).toContain("One-sided · Black and white");
    b.desk.close();
  });

  test("a paper printed yesterday shows its sheets, when and how many; one more set is asked for and sent as such, and closing the drawer takes that back", async () => {
    const b = await openPrint({ facts: { ...FACTS, already: [ALREADY] } });
    expect(b.t.job.answer?.code).toBe("print.printed_already");
    expect(model(b.t.job)).toMatchObject({ stage: "out", out: { sheets: 5 } });
    expect(b.t.off("does:print_n_sheets")).toBe("not there");
    expect(b.t.says()).toContain("2027-01-10");
    expect(b.t.press("print:again")).toBe("");
    await until(() => b.t.job.ready && b.t.job.answer?.code === undefined);
    b.desk.show({ is: "job", job: b.t.job }); b.desk.show(null);
    await wait();
    const again = { ...b, t: await b.tool(MIRA, INPUT) };
    await until(() => again.t.job.ready);
    expect(again.t.off("does:print_n_sheets")).toBe("not there");
    expect(again.t.press("print:again")).toBe("");
    await until(() => again.t.job.ready && again.t.job.answer?.code === undefined);
    sight(again);
    expect(again.t.says()).toContain("once more");
    expect(again.t.press("does:print_n_sheets")).toBe("");
    await until(() => b.sent.some((p) => p.do === "request_effect"));
    expect(b.sent.find((p) => p.do === "request_effect")).toMatchObject({ content: { again: { print: ALREADY.key, sheets: 5 } } });
    b.desk.close();
  });

  test("a print that he took back says so: it does not wait for its turn any more", async () => {
    const b = await openPrint({ facts: FACTS });
    const eff = await print(b);
    expect(b.t.press("stand:cancel")).toBe("");
    await until(() => b.desk.lineAt(eff)?.state === "cancelled");
    expect(b.t.stand()).toMatchObject({ at: 0, ball: "rests" });
    expect(b.t.says()).toContain("Stopped, nothing was sent");
    expect(b.t.says()).not.toContain("Waiting for its turn");
    expect(b.t.off("does:print_n_sheets")).toBeUndefined();
    b.desk.close();
  });

  test("the printer jams while the drawer is closed: the question hangs on the board before every memo, and one press opens it", async () => {
    const b = await openPrint({ facts: FACTS });
    const eff = await print(b); b.desk.show(null);
    const mira = (): ReturnType<Bench["desk"]["pupils"]>[number] => b.desk.pupils().find((p) => p.key === MIRA)!, before = tagOf(b.desk, mira());
    b.page.jobs.step(eff, { state: "uncertain", code: "still_printing", ask: "nothing" }); await wait();
    expect(tagOf(b.desk, mira())?.word).toBe(before?.word);
    b.page.jobs.step(eff, { state: "uncertain", code: "how_many_sheets", ask: "sheets" }); await wait();
    const t = tagOf(b.desk, mira())!;
    expect(t).toMatchObject({ word: "asks_sheets", asks: "print" });
    t.go();
    await until(() => (b.desk.sheet as { job?: Tool["job"] } | null)?.job?.line?.effect === eff);
    expect(tagOf(b.desk, b.desk.pupils().find((p) => p.key === VEGA)!)?.asks).toBeUndefined();
    b.page.jobs.step(eff, { state: "confirmed", ask: "nothing" }); await wait();
    expect(tagOf(b.desk, mira())?.word).not.toBe("asks_sheets");
    b.desk.close();
  });

  test("three papers, one sheet short: the paper that is missing is named, and each pile has its own count", async () => {
    const b = await openPrint({ facts: { ...FACTS, files: THREE } });
    const eff = await print(b); b.page.jobs.step(eff, { state: "refused", code: "sheets_missing", sheets_out: 6 }); await until(() => b.t.job.line?.state === "refused");
    expect(model(b.t.job).short?.papers).toEqual([{ index: 0, title: "Clinic 9", out: 5, left: 0 }, { index: 1, title: "Daily basic", out: 1, left: 0 }, { index: 2, title: "Daily advanced", out: 0, left: 1 }]);
    const missing = b.t.drawn().find((n) => n.props.class === "pr-feeder")!;
    expect(text(missing)).toContain("Daily advanced");
    expect(text(missing)).not.toContain("Clinic 9");
    const tray = b.t.drawn().find((n) => n.props.class === "pr-tray")!;
    expect(all(tray).filter((n) => n.props.class === "pr-each").map((n) => text(n).trim())).toEqual(["5", "1"]);
    b.desk.close();
  });

  test("a colour print still waits while he sets black and white: the slip says what waits", async () => {
    const b = await openPrint({ facts: FACTS });
    await print(b);
    expect(model(b.t.job).waits).toBe("");
    b.t.job.set({ color: "monochrome" }); await until(() => b.t.job.ready);
    expect(b.t.says()).toContain("Still waiting: Two-sided · Colour");
    b.desk.close();
  });

  test("one sheet is one sheet, and his own answer sheet is headed as his", async () => {
    const b = await openPrint({ subject: `teacher:${TEACHER}`, input: { subject: `teacher:${TEACHER}`, day: TODAY, thing: "answers-set" }, facts: { ...FACTS, files: [{ name: "a.pdf", sha256: SHA_B, pages: 2, role: "answer", answers: "known", title: "Clinic answers" }] } });
    expect(b.t.says()).toContain("Print 1 sheet");
    expect(b.t.says()).not.toContain("Print 1 sheets");
    expect(b.t.says()).toContain("For the teacher");
    expect(b.t.says()).not.toContain("The class");
    b.desk.close();
  });
});

describe("Q43 answers are teacher-only, and R43 refusals explain their way out", () => {
  test("Q43 refuses answer key on a pupil or mixed packet, allows teacher-only answer sheet", async () => {
    const mixed = await openPrint({
      facts: {
        files: [
          { name: "clinic.pdf", sha256: SHA_A, pages: 2, role: "student" },
          { name: "clinic-answer.pdf", sha256: SHA_B, pages: 1, role: "answer", answers: "known" },
        ],
        printers: [{ name: "bench", state: "ready" }],
        found: [],
      },
    });
    mixed.t.look();
    expect(mixed.t.job.answer?.code).toBe("answer_key_in_print");
    expect(mixed.t.off("does:print_n_sheets")).toBeDefined();
    mixed.desk.close();

    const teacher = await openPrint({
      subject: `teacher:${TEACHER}`,
      input: { subject: `teacher:${TEACHER}`, day: TODAY, thing: "answers-set" },
      facts: {
        files: [{ name: "clinic-answer.pdf", sha256: SHA_B, pages: 2, role: "answer", answers: "known", title: "Clinic answers" }],
        printers: [{ name: "bench", state: "ready", color: true, twoSided: true }],
        found: [],
      },
    });
    teacher.t.look();
    expect(teacher.t.job.answer?.code).toBeUndefined();
    expect(model(teacher.t.job).answerOnly).toBe(true);
    expect(teacher.t.off("does:print_n_sheets")).toBeUndefined();
    teacher.desk.close();
  });

  test("Q43 sheet_incomplete and sheets_differ show plain words and never raw codes on the main line", async () => {
    const b = await openPrint({
      facts: {
        files: [{ name: "clinic.pdf", sha256: SHA_A, pages: 2, role: "student" }],
        printers: [{ name: "bench", state: "ready" }],
        found: [],
      },
    });
    const eff = effectKey("tap-sheet-inc");
    b.page.jobs.lines.set(eff, {
      effect: eff, kind: "print", job: "print", subject: MIRA, thing: PAPER_A, day: TODAY,
      state: "refused", code: "sheet_incomplete", cancel_s: 0, ahead: 0, ask: "nothing",
      sheets_total: 1, stop_printer_first: false, printer: "bench",
    });
    b.desk.hear({ is: "effect", seq: 10, line: b.page.jobs.lines.get(eff)! }, 1);
    await wait();
    expect(b.t.says()).toContain("Printed together");
    expect(b.t.says()).not.toContain("sheet_incomplete");
    b.desk.close();
  });
});

describe("Q44 Drive and phone", () => {
  const ONE = {
    files: [{ name: "clinic.pdf", sha256: SHA_A, pages: 4, role: "student", title: "Clinic: unit 3/4" }], printers: [{ name: "bench", state: "ready", color: true, twoSided: true }], found: [],
    pupil: { key: MIRA, revision: "r1", props: { name: "Mira" } }, on_drive: [] as { content: string }[], open: [] as object[],
  };
  const INPUT = { subject: MIRA, student: MIRA, day: TODAY, thing: PAPER_A, paper: PAPER_A };

  test("Q44 a print that waits is taken back before the paper goes to Drive; there he sees under which name, and one press puts it there", async () => {
    const b = await openPrint({ facts: ONE });
    b.page.jobs.open("drive", "open", MIRA);
    sight(b);
    expect(b.t.press("does:print_n_sheets")).toBe("");
    await until(() => b.t.job.line !== undefined);
    const eff = b.t.job.line!.effect, sends = (): Record<string, unknown>[] => b.sent.filter((p) => p.do === "request_effect") as never;
    expect(b.t.press("print:drive")).toBe("");
    await until(() => b.desk.lineAt(eff)?.state === "cancelled" && b.t.job.edits["to"] === "drive" && b.t.job.ready);
    // The draft is another one than he saw: nothing has gone to Drive yet.
    expect(sends()).toHaveLength(1);
    expect(sight(b)).toEqual(blocksOf(b));
    expect(b.t.says()).toContain("Mira");
    expect(b.t.says()).toContain("Clinic unit 3 4");
    expect(b.t.off("does:print_n_sheets")).toBe("not there");
    expect(b.t.press("does:put_on_drive")).toBe("");
    await until(() => sends().length === 2 && b.t.job.line?.kind === "drive");
    expect(sends()[1]).toMatchObject({ kind: "drive", subject: MIRA, thing: PAPER_A, recipient: "drive:papers", sheets_total: 0, content: { pupil: "Mira", title: "Clinic unit 3 4", version: "v1", files: [{ sha256: SHA_A }] } });
    expect(sends()[1]).not.toHaveProperty("replaces");
    b.page.jobs.step(b.t.job.line!.effect, { state: "confirmed" });
    await until(() => b.t.job.line?.state === "confirmed");
    expect(b.t.says()).toContain("It lies on Drive");
    expect(b.t.says()).not.toContain("came out");
    expect(b.t.off("does:put_on_drive")).toBe("not there");
    b.desk.close();
  });

  test("Q44 once the print has begun nothing goes to Drive: no key while it prints, and off with the reason when nobody knows", async () => {
    const b = await openPrint({ facts: ONE });
    sight(b);
    expect(b.t.press("does:print_n_sheets")).toBe("");
    await until(() => b.t.job.line !== undefined);
    const eff = b.t.job.line!.effect;
    b.page.jobs.step(eff, { state: "sending" });
    await until(() => b.t.stand().is === "sending");
    // While it prints as it should there is no such key at all, so no press can bring the paper out twice; "count first" is said once nobody knows.
    expect(b.t.off("print:drive")).toBe("not there");
    b.page.jobs.step(eff, { state: "uncertain", code: "printer_unreachable" });
    await until(() => b.t.stand().is === "uncertain");
    expect(b.t.off("print:drive")).toContain("count the sheets first");
    b.desk.close();
  });

  test("Q44 a print that began between his look and his press stays a print: nothing goes to Drive", async () => {
    const b = await openPrint({ facts: ONE });
    sight(b);
    expect(b.t.press("does:print_n_sheets")).toBe("");
    await until(() => b.t.job.line !== undefined);
    const eff = b.t.job.line!.effect;
    expect(b.t.press("print:drive")).toBe("");
    b.page.jobs.step(eff, { state: "sending" });
    await wait(300);
    if (b.desk.lineAt(eff)?.state !== "cancelled") expect(b.t.job.edits["to"]).toBeUndefined();
    expect(b.sent.filter((p) => p.do === "request_effect")).toHaveLength(1);
    b.desk.close();
  });

  test("Q44 the contract lets only a whole paper of one pupil go to Drive, never beside a print that may still come out, and never the same file twice", () => {
    const d = (more: object = {}, input: object = INPUT): ReturnType<typeof draftOf> => draftOf(printKind as JobKind, input, printKind.facts.parse({ ...ONE, ...more }) as never, printKind.edits.parse({ to: "drive" }));
    const open = (state: string): object => ({ open: [{ kind: "print", subject: MIRA, thing: PAPER_A, state }] });
    const there = (sha256: string): object => ({ on_drive: [{ content: JSON.stringify({ files: [{ name: "x.pdf", sha256, pages: 1 }], pupil: "Mira", title: "t", version: "v1" }) }] });
    expect(d()).toMatchObject({ recipient: "drive:papers", stops: [], content: { version: "v1" } });
    expect(d(open("queued")).stops).toEqual(["print.waits_still"]);
    for (const s of ["sending", "uncertain"]) expect(d(open(s)).stops).toEqual(["print_has_begun"]);
    expect(d({ open: [{ kind: "print", subject: VEGA, thing: PAPER_A, state: "sending" }] }).stops).toEqual([]);
    expect(d(there(SHA_A)).stops).toEqual(["print.on_drive"]);
    expect(d(there(SHA_B))).toMatchObject({ stops: [], content: { version: "v2" } });
    expect(d({ files: [...ONE.files, { name: "b.pdf", sha256: SHA_B, pages: 1, role: "student" }] }).stops).toContain("print.drive_one_file");
    expect(d({ files: [{ ...ONE.files[0]!, role: "answer" }] }).stops).toContain("answer_key_in_print");
    expect(d({ files: [] }).stops).toContain("file_missing");
    expect(d({ pupil: undefined }, { subject: "class:Part 1", day: TODAY, thing: PAPER_A }).stops).toContain("print.drive_pupil_only");
  });

  test("Q44 through the real service, runner and a false edu-ops: taken back, uploaded once, and the board names an earlier print", async () => {
    const h = new Both();
    await h.open();
    try {
      expect(await h.press({ do: "choose_clinic", tap: "print-drive-c", decided: { ...SAID, options: ["take", "skip"], expected: "solves similar", check_on: "2027-01-18" }, student: MIRA, kind: "similar_items", occasion: "weak_concept", title: "Clinic sheet", sources: [SITTINGS.mira_mid], items: [itemKey(11)], types: [], dropped: [], on: TODAY })).toMatchObject({ is: "kept" });
      const input = { subject: MIRA, student: MIRA, day: TODAY, thing: paperKey("print-drive-c"), papers: [paperKey("print-drive-c")] };
      expect(await h.send(await h.view("print", input, { printer: "bench" }), "print-drive-1")).toMatchObject({ is: "kept" });
      const waits = await h.view("print", input, { to: "drive" });
      expect(waits.view.presses[0]!.off).toBe("print.waits_still");
      expect(await h.press({ do: "cancel", tap: "print-drive-2", effect: effectKey("print-drive-1") })).toMatchObject({ is: "kept" });
      const pv = await h.view("print", input, { to: "drive" });
      expect(pv.view.presses[0]!.off).toBeUndefined();
      expect(await h.send(pv, "print-drive-3")).toMatchObject({ is: "kept" });
      await h.live(60, () => h.effect("print-drive-3").state === "confirmed");
      expect(h.ran("print apply")).toBe(0);
      expect(h.effect("print-drive-3").reason).toBe("");
      expect((await h.view("print", input, { to: "drive" })).view.presses[0]!.off).toBe("print.on_drive");
    } finally { await h.close(); }
  });

  test("Q44 on the phone the view is whole and Print says Ready for the PC", async () => {
    const b = await openPrint({
      size: "phone",
      facts: {
        files: [{ name: "clinic.pdf", sha256: SHA_A, pages: 4, role: "student", title: "Phone preview" }],
        printers: [{ name: "bench", state: "ready", color: true, twoSided: true }],
        found: [],
      },
    });
    b.t.look();
    expect(b.t.says()).toContain("Phone preview");
    expect(b.t.off("does:print_n_sheets")).toBe("Ready for the PC");
    expect(b.t.press("does:print_n_sheets")).toBe("Ready for the PC");
    expect(b.sent).toHaveLength(0);
    b.desk.close();
  });
});

describe("R12 waits/input, R92 nothing pressed before answer, and real service Jobs integration", () => {
  test("waits and input return null for future-day papers and match only the same paper effect", () => {
    const future = paperRow(PAPER_B, MIRA, "2027-01-20", "chosen");
    const due = paperRow(PAPER_A, MIRA, TODAY, "chosen");
    const eff = effectRow("e-1", MIRA, PAPER_A, "uncertain", "still_printing");
    expect(printFace.waits(future, TODAY)).toBe(false);
    expect(printFace.waits(due, TODAY)).toBe(true);
    expect(printFace.waits(eff, TODAY)).toBe(true);
    expect(printFace.input({ key: MIRA } as never, future, TODAY)).toBeNull();
    expect(printFace.input({ key: MIRA } as never, due, TODAY)).toEqual({ subject: MIRA, student: MIRA, day: TODAY, thing: PAPER_A, paper: PAPER_A });
    expect(printFace.mine?.({ effect: "e-1", thing: PAPER_A } as never, { thing: PAPER_B })).toBe(false);
    expect(printFace.mine?.({ effect: "e-1", thing: PAPER_A } as never, { thing: PAPER_A })).toBe(true);
  });

  test("nothing is pressed before job.answer arrives", async () => {
    const b = await bench({ faces: [printFace], kinds: [printKind as JobKind] });
    b.page.jobs.open("print", "open", MIRA);
    b.page.jobs.reading = true;
    const t = await b.tool(MIRA, { subject: MIRA, student: MIRA, day: TODAY, thing: PAPER_A, paper: PAPER_A });
    expect(t.job.reading).toBe(true);
    expect(t.off("print:drive")).toBeDefined();
    expect(b.sent).toHaveLength(0);
    b.desk.close();
  });

  test("real service Jobs reads last_print and printers_used from the seeded store with empty edits", async () => {
    const mem = seededMemory();
    const paper = paperKey("tap-print-svc-1");
    const actions = [
      { action_type: "choose_clinic", parameters: { this: storeRef("lesson_decision", "d-svc-print-1"), paper: storeRef("paper", paper), student: storeRef("student", MIRA), kind: "wrong_items", occasion: "book_or_lesson", title: "Service clinic", items: [storeRef("item", itemKey(11))], types: [], dropped: [], sources: [], made_on: TODAY, teacher: storeRef("teacher", TEACHER), proposal_by: "nobody", seen: [], options: ["choose"], blind: false, on_paper_first: false, device: "pc", tapped_at: timeAt(1), choice: "choose", expected: "all right", check_on: TODAY } },
      { action_type: "name_first", parameters: { this: storeRef("effect_gate", "print"), kind: "print", subject: MIRA, teacher: storeRef("teacher", TEACHER) } },
      { action_type: "request_effect", parameters: { this: storeRef("effect", "e-svc-prev"), kind: "print", job: "print", subject: MIRA, student: storeRef("student", MIRA), thing: paper, paper: storeRef("paper", paper), papers: [storeRef("paper", paper)], day: TODAY, recipient: "printer:p-0a1b2c3d", digest: "0".repeat(64), base: "", content: JSON.stringify({ printer: "Hall" }), uses: [], sheets_total: 2, teacher: storeRef("teacher", TEACHER), device: "pc", tapped_at: timeAt(2) } },
      { action_type: "take_turn", parameters: { effect: storeRef("effect", "e-svc-prev") } },
      { action_type: "begin_effect", parameters: { effect: storeRef("effect", "e-svc-prev"), digest: "0".repeat(64), base: "", plan_dir: "/tmp/p" } },
      { action_type: "confirm_effect", parameters: { effect: storeRef("effect", "e-svc-prev"), readback: JSON.stringify({ batch: "b".repeat(64) }) } },
    ];
    const r = mem.batch({ request_id: "print-svc-setup", actions: actions.map((a, i) => ({ ...a, request_id: String(i + 1) })) }, timeAt(3));
    if (!r.ok) throw new Error(`setup failed at ${r.item} (${actions[r.item]?.action_type}): ${r.code} ${r.failed.join(" ")}`);
    const ops: OpAnswers = {
      ask: async () => null,
      others: async () => ({
        files: [{ name: "clinic.pdf", sha256: SHA_A, pages: 4, role: "student", title: "Service clinic" }],
        printers: [{ name: "bench", state: "ready", color: true, twoSided: true }],
        found: [{ id: "p-0a1b2c3d", name: "Hall", state: "ready", color: true, twoSided: true }],
      }),
    };
    const jobs = new Jobs({ store: asServiceStore(mem), ops, now: () => Date.now(), dir: "/tmp/gang-a-test-print-svc" });
    const ans = await jobs.view("print", { input: { subject: MIRA, student: MIRA, day: TODAY, thing: paper, paper }, edits: {}, size: "pc" }, TEACHER);
    expect(ans).not.toBeNull();
    expect(ans!.code).toBeUndefined();
    expect(ans!.recipient).toBe("printer:p-0a1b2c3d");
    expect(ans!.content).toMatchObject({ color: "color", sides: "two-sided-long-edge", copies: 1, sheets: 2, printer: "Hall" });
    // It came out on that day: the button is stopped by the service itself, and one more set of exactly that print goes.
    expect(ans!.view.presses[0]).toMatchObject({ word: "print_n_sheets", fill: { n: 2 }, off: "print.printed_already" });
    const once = await jobs.view("print", { input: { subject: MIRA, student: MIRA, day: TODAY, thing: paper, paper }, edits: { again: "e-svc-prev" }, size: "pc" }, TEACHER);
    expect(once!.view.presses[0]!.off).toBeUndefined();
    // K8: the real service brings what the printers can do, which were used, and the last one.
    expect(ans!.beside).toEqual({
      files: [{ title: "Service clinic" }], printers: [{ name: "bench", state: "ready", color: true, twoSided: true }], found: [{ id: "p-0a1b2c3d", name: "Hall", state: "ready", color: true, twoSided: true }],
      used: [], last: "p-0a1b2c3d", already: { print: "e-svc-prev", day: TODAY, at: timeAt(3) },
    });
  });
});
