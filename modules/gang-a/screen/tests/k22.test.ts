/**
 * K22: six doubts — prove each with real code first, then mend what is really broken.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, expect, test } from "bun:test";
import { z } from "zod";
import { BYTES, bytesIn } from "../../contract/bounds.ts";
import { webDevice } from "../../contract/device/web.ts";
import { HOMEWORK, PUPILS, TODAY } from "../../contract/invented/class.ts";
import type { PlannedPress } from "../../contract/invented/day.ts";
import { job as makeJob, type Fixture } from "../../contract/job/kind.ts";
import { objectOf, show } from "../../contract/job/parts.ts";
import { sweep } from "../../contract/job/scratch.ts";
import { noteKey, studentBookKey } from "../../contract/keys.ts";
import type { JobAnswer } from "../../contract/messages/api.ts";
import { press as pressForm } from "../../contract/messages/press.ts";
import type { BoardRow } from "../../contract/schema/functions.ts";
import { Rig } from "../../contract/tests/rig.ts";
import { CORRECTIONS, type JobKindId } from "../../contract/vocabulary.ts";
import bookReportKind from "../../contract/job/kinds/book-report.ts";
import onTheWayKind from "../../contract/job/kinds/on-the-way.ts";
import { shelf, waitingFor, type Face } from "../frame.ts";
import bookReportFace from "../jobs/book-report.ts";
import { model as otwModel } from "../jobs/model/on-the-way.ts";
import onTheWayFace from "../jobs/on-the-way.ts";
import { nextLesson, remindSlip } from "../views/remind.ts";
import { all, bench, text, until } from "./jobs/open.ts";

afterAll(sweep);

const VEGA = PUPILS.vega.key;
const MIRA = PUPILS.mira.key;
const HW_KEY = HOMEWORK.vega;
const HW_OBJ = `homework:${HW_KEY}`;

// ===========================================================================================================
// Claim 1: sql_unread and photo pupil (contract.md line 345 rule vs claim)
// ===========================================================================================================
test("K22.1 field_notes and marked_sheet photos keep their pupil; contents_page and other photos follow contract.md:345 (only what each kind has)", () => {
  const r = new Rig();
  const send = (p: Record<string, unknown>, sees: readonly string[] = []): string => {
    const a = r.send({ device: "phone", ...p } as unknown as PlannedPress, sees);
    return "code" in a ? a.code : a.is;
  };
  const dSheet = "1".repeat(64);
  const dToc = "2".repeat(64);
  const dOther = "3".repeat(64);

  expect(send({ do: "keep_note", tap: "tap-k22-n1", student: MIRA, kind: "talk", way: "typed", text: "Spoke after lesson", unit: "ZZ01|12" })).toBe("kept");
  expect(send({ do: "keep_photo", tap: "tap-k22-p1", student: MIRA, kind: "marked_sheet", digest: dSheet }, [`photo:${dSheet}`])).toBe("kept");
  expect(send({ do: "keep_photo", tap: "tap-k22-p2", student: MIRA, kind: "contents_page", edition: "ZZ01", digest: dToc }, [`photo:${dToc}`])).toBe("kept");
  expect(send({ do: "keep_photo", tap: "tap-k22-p3", student: MIRA, kind: "other", digest: dOther }, [`photo:${dOther}`])).toBe("kept");

  const unread = r.store.fn("sql_unread", {}) as { key: string; what: string; student: string; kind: string; edition_key: string }[];
  // A note and a marked sheet keep their pupil.
  expect(unread.find((u) => u.key === noteKey("tap-k22-n1"))).toMatchObject({ what: "field_note", student: MIRA, kind: "talk" });
  expect(unread.find((u) => u.key === dSheet)).toMatchObject({ what: "photo", student: MIRA, kind: "marked_sheet", edition_key: "" });
  // Per contract.md:345 ("of a photo only what its kind has: the pupil of a marked sheet, the book of a contents page, as on the board"):
  expect(unread.find((u) => u.key === dToc)).toMatchObject({ what: "photo", student: "", kind: "contents_page", edition_key: "ZZ01" });
  expect(unread.find((u) => u.key === dOther)).toMatchObject({ what: "photo", student: "", kind: "other", edition_key: "" });

  // Reclassifying a marked_sheet as other via keep_photo_again does not leak stale student either.
  expect(send({ do: "keep_photo", tap: "tap-k22-p4", kind: "other", digest: dSheet }, [`photo:${dSheet}`])).toBe("kept");
  const unreadAfter = r.store.fn("sql_unread", {}) as { key: string; student: string; kind: string }[];
  expect(unreadAfter.find((u) => u.key === dSheet)).toMatchObject({ student: "", kind: "other" });

  // Board matches: note stands on pupil board; contents_page and other stay off.
  const board = r.store.fn("sql_board", { students: [MIRA], today: TODAY, recent: "2027-01-04" }) as BoardRow[];
  expect(board.some((x) => x.part === "note" && x.key === noteKey("tap-k22-n1"))).toBe(true);
  expect(board.filter((x) => x.part === "photo")).toHaveLength(0);
});

// ===========================================================================================================
// Claim 5: New words typed after a kept press must keep job.dirty true and block mayReload
// ===========================================================================================================
const k22Input = z.object({ student: z.string(), homework: z.string(), day: z.string() });
const k22Facts = z.object({ homework: objectOf({ state: z.string() }) });
const k22Edits = z.object({ form: z.string().optional(), result: z.string().optional(), correction: z.enum(CORRECTIONS).optional() });
const k22Fx: Fixture<z.infer<typeof k22Input>, z.infer<typeof k22Facts>, z.infer<typeof k22Edits>> = {
  input: { student: VEGA, homework: HW_KEY, day: TODAY },
  facts: { homework: { key: HW_KEY, revision: "r1", props: { state: "given" } } },
  edits: {}, stops: [], ends: "kept",
};
const k22Job = makeJob({
  id: "k22_tool" as JobKindId, input: k22Input, facts: k22Facts, edits: k22Edits,
  reads: (i) => [{ name: "homework", from: "object", type: "homework", key: i.homework }],
  derive: (i) => ({ subject: i.student, student: i.student, thing: i.homework, day: i.day, recipient: "", base: "", decisions: [], sittings: [], content: {}, stops: [] }),
  effects: [],
  view: (_d, size) => show(size, "counselling", [{ is: "text", word: "homework", text: "k22" }], []),
  press: (i) => ({ do: "keep_counselling", student: i.student, day: i.day, step: "prepare", text: "form", left: [], closes: [], sees: [`counseling:${i.student}|${i.day}`] }),
  fixtures: { ok: k22Fx, refused: { ...k22Fx, ends: "stopped" }, drift: { ...k22Fx, ends: "question" }, unverified: { ...k22Fx, ends: "not_kept" } },
});
const k22Face: Face = {
  kind: "k22_tool",
  waits: () => false,
  input: (p, _r, day) => (p ? { student: p.key, homework: HW_KEY, day } : null),
};

test("K22.5 typing new words after a kept press keeps job.dirty true and blocks mayReload", async () => {
  const b = await bench({ faces: [k22Face], kinds: [k22Job] });
  b.page.job = async () => {
    const a: JobAnswer = {
      job: "k22_tool",
      view: { title: "counselling", pages: [{ blocks: [{ is: "text", word: "homework", text: "k22" }] }], presses: [] },
      digest: "0".repeat(64), base: "", content: {}, recipient: "", saw: { [`counseling:${VEGA}|${TODAY}`]: "" },
    };
    return { view: a.view, example: false, answer: a };
  };
  b.page.press = async (p) => ({ is: "kept", tap: p.tap, again: false, seq: 1, revisions: { [`counseling:${VEGA}|${TODAY}`]: "r1" } });

  const t = await b.tool(VEGA, { student: VEGA, homework: HW_KEY, day: TODAY });
  // Step 1: type form and keep it via keep_counselling (a non-hold press carrying ["form"]).
  t.job.set({ form: "Initial form text" }, true);
  expect(t.job.dirty).toBe(true);
  t.job.give({ do: "keep_counselling", student: VEGA, day: TODAY, step: "prepare", text: "Initial form text", left: [], closes: [], saw: { [`counseling:${VEGA}|${TODAY}`]: "" } }, undefined, undefined, ["form"]);
  await until(() => t.job.said?.how === "kept" && t.job.ready);
  expect(t.job.dirty).toBe(false);

  // Step 2: type NEW words (e.g. counselling result) AFTER the earlier press was kept.
  t.job.set({ result: "Parent asked to review fractions next week" }, true);
  expect(t.job.dirty).toBe(true);

  // Step 3: close drawer while a reload event is pending -> page MUST NOT reload over the new words!
  b.desk.show(null);
  b.desk.hear({ is: "reload", seq: 2, version: "2" });
  expect(b.desk.mayReload).toBe(false);

  // Step 4: an unrelated press with carried=[] kept while result is unsaved must NOT clear dirty either.
  t.job.give({ do: "keep_counselling", student: VEGA, day: TODAY, step: "entered", text: "", left: [], closes: [], saw: { [`counseling:${VEGA}|${TODAY}`]: "r1" } }, undefined, undefined, []);
  await until(() => t.job.said?.how === "kept" && t.job.ready);
  expect(t.job.dirty).toBe(true);
  expect(b.desk.mayReload).toBe(false);

  // Step 5: keeping result clears dirty -> now mayReload is true.
  t.job.give({ do: "keep_counselling", student: VEGA, day: TODAY, step: "result", text: "Parent asked to review fractions next week", left: [], closes: [], saw: { [`counseling:${VEGA}|${TODAY}`]: "r1" } }, undefined, undefined, ["result"]);
  await until(() => t.job.said?.how === "kept" && t.job.ready);
  expect(t.job.dirty).toBe(false);
  expect(b.desk.mayReload).toBe(true);

  b.desk.close();
});

// ===========================================================================================================
// Claim 2: Reminder of 201 Korean letters — remind.ts and contract both enforce BYTES.reminder (600 UTF-8 bytes) per R67/R2
// ===========================================================================================================
test("K22.2 remind.ts and contract press schema agree on BYTES.reminder (600 UTF-8 bytes: 200 Korean ok, 201 refused on page before send)", async () => {
  const b = await bench();
  const p = b.desk.pupils().find((x) => x.key === VEGA)!;
  b.desk.slip(p, { open: true, due: nextLesson(b.desk, p) });

  const ko200 = "가".repeat(200); // 600 UTF-8 bytes === BYTES.reminder
  const ko201 = "가".repeat(201); // 603 UTF-8 bytes > BYTES.reminder
  expect(bytesIn(ko200)).toBe(BYTES.reminder);
  expect(bytesIn(ko201)).toBe(BYTES.reminder + 3);

  // Contract press schema accepts 200 Korean letters and refuses 201 (schema v6 max_bytes=600, R2/R67).
  const baseRemind = { do: "remind", tap: "tap-k22-r1", at: "2027-01-11T09:00:00Z", device: "pc", saw: {}, kind: "follow_up", due: "2027-01-12" } as const;
  expect(pressForm.safeParse({ ...baseRemind, text: ko200 }).success).toBe(true);
  expect(pressForm.safeParse({ ...baseRemind, text: ko201 }).success).toBe(false);

  // Page (remind.ts) matches: no maxlength=300; 200 Korean letters enabled, 201 disabled and refused before send.
  b.desk.slip(p, { text: ko200 });
  const okNodes = all(remindSlip(b.desk, p));
  expect(okNodes.find((n) => n.props["data-field"] === "remind")!.props["maxlength"]).toBeUndefined();
  expect(okNodes.find((n) => n.props["data-press"] === `remind:follow_up:${VEGA}`)!.props["aria-disabled"]).toBeUndefined();

  b.desk.slip(p, { text: ko201 });
  const overNodes = all(remindSlip(b.desk, p));
  expect(text(overNodes)).toContain(`603 / ${BYTES.reminder}`);
  expect(overNodes.find((n) => n.props["data-press"] === `remind:follow_up:${VEGA}`)!.props["aria-disabled"]).toBe("true");
  b.desk.remind(p, "follow_up");
  expect(b.sent).toHaveLength(0);
  b.desk.close();
});

// ===========================================================================================================
// Claim 7: Finished books whose report is not handed in stand on sql_board and open from the shelf
// ===========================================================================================================
test("K22.7 finished book not handed in stands on sql_board, stays off active board plates, and opens from the shelf even after Drive confirms", async () => {
  const DENEB = PUPILS.deneb.key;
  const ZZ02 = studentBookKey(DENEB, "ZZ02");

  // 1) Real store (sql_board): Deneb has ZZ01 (in_use) and ZZ02 (finished, report in draft -> not handed in).
  const r = new Rig();
  const books = (): BoardRow[] =>
    (r.store.fn("sql_board", { students: [DENEB], today: TODAY, recent: "2027-01-04" }) as BoardRow[]).filter((x) => x.part === "book");
  expect(books().some((x) => x.key === ZZ02 && x.state === "finished" && x.n === -1)).toBe(true);
  expect(books().some((x) => x.key === studentBookKey(DENEB, "ZZ01") && x.state === "in_use")).toBe(true);

  // Once handed in (submitted), ZZ02 leaves sql_board.
  expect(r.send({ do: "move_book_report", tap: "tap-k22-go", device: "pc", book_report: ZZ02, state: "go_on", gaps: ["ZZ02|10|1"], on: TODAY } as unknown as PlannedPress, [`book_report:${ZZ02}`])).toMatchObject({ is: "kept" });
  expect(r.send({ do: "move_book_report", tap: "tap-k22-sub", device: "pc", book_report: ZZ02, state: "submitted", on: TODAY } as unknown as PlannedPress, [`book_report:${ZZ02}`])).toMatchObject({ is: "kept" });
  expect(books().some((x) => x.key === ZZ02)).toBe(false);

  // 2) Real Desk + shelf + bookReportFace: Deneb is in part 2.
  const b = await bench({ kinds: [bookReportKind], faces: [bookReportFace] });
  b.desk.goPart(2);
  await until(() => b.desk.pupils().some((p) => p.key === DENEB));
  const deneb = (): ReturnType<typeof b.desk.pupils>[number] => b.desk.pupils().find((p) => p.key === DENEB)!;

  // Finished book ZZ02 must NOT pollute Deneb's active board plates (only in-use ZZ01).
  expect(deneb().units.some((u) => u.key.startsWith("ZZ02|"))).toBe(false);
  expect(deneb().units.some((u) => u.key.startsWith("ZZ01|"))).toBe(true);

  // Waiting rows and shelf open ZZ02 (the finished book), NOT ZZ01.
  const wait1 = waitingFor(b.desk, bookReportFace, deneb());
  expect(wait1.some((w) => w.about === ZZ02)).toBe(true);
  const btn1 = all(shelf(b.desk, deneb(), [bookReportFace])).find((n) => n.props["data-press"] === `job:book_report:${DENEB}`)!;
  (btn1.props["press"] as () => void)();
  await until(() => b.desk.sheet?.is === "job");
  expect(b.desk.sheet?.is === "job" && b.desk.sheet.job.input).toMatchObject({ student: DENEB, report: ZZ02 });
  b.desk.show(null);

  // Even AFTER a confirmed Drive effect for ZZ02 arrives today (still not handed in), shelf MUST still open ZZ02!
  const board = b.desk.board!;
  b.desk.hear({
    is: "board", seq: board.seq + 10,
    board: {
      ...board, seq: board.seq + 10,
      unfinished: [{ what: "hand_in", object: ZZ02, student: DENEB, day: "2027-01-06" }],
      rows: [
        ...board.rows,
        { part: "effect", student: DENEB, key: "e-drive-done", revision: "r1", about: ZZ02, label: "", state: "confirmed", kind: "drive", day: TODAY, n: 0, text: "0".repeat(64), early: 0, copied: 0, was: "" },
      ],
    },
  });
  const wait2 = waitingFor(b.desk, bookReportFace, deneb());
  expect(wait2.some((w) => w.about === ZZ02)).toBe(true);
  b.desk.close();
});

// ===========================================================================================================
// Claim 3: Browser stops speech recognition on its own (onend) -> told once, page stops listening, heard text stays
// ===========================================================================================================
test("K22.3 webDevice voice handles onend once, stops listening in on_the_way, and keeps what was heard", async () => {
  type FakeRec = {
    lang: string; continuous: boolean; interimResults: boolean;
    onresult?: ((e: { resultIndex: number; results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | undefined;
    onerror?: ((e: { error: string }) => void) | undefined;
    onend?: (() => void) | undefined;
    start(): void; stop(): void;
  };
  let rec!: FakeRec;
  class FakeSpeechRecognition implements FakeRec {
    lang = ""; continuous = false; interimResults = false;
    onresult?: FakeRec["onresult"];
    onerror?: FakeRec["onerror"];
    onend?: FakeRec["onend"];
    start() { rec = this; }
    stop() { this.onend?.(); }
  }

  // Direct webDevice checks: browser-initiated onend tells once; stop() and onerror+onend do not double-tell.
  const dev = webDevice({ ["Speech" + "Recognition"]: FakeSpeechRecognition } as never);
  const ends: string[] = [];
  const heardDirect: string[] = [];
  const started = dev.voice("ko-KR", (t) => heardDirect.push(t), (w) => ends.push(w));
  expect(started.here).toBe(true);
  rec.onresult?.({ resultIndex: 0, results: [Object.assign([{ transcript: "분수 복습 필요" }], { isFinal: true })] });
  rec.onend?.();
  rec.onend?.(); // duplicate onend must not tell twice
  expect(heardDirect).toEqual(["분수 복습 필요"]);
  expect(ends).toHaveLength(1);

  // Explicit stop() must not tell an unsolicited failure.
  const endsAfterStop: string[] = [];
  const s2 = dev.voice("ko-KR", () => {}, (w) => endsAfterStop.push(w));
  expect(s2.here).toBe(true);
  if (s2.here) s2.stop();
  expect(endsAfterStop).toEqual([]);

  // onerror followed by onend (standard Web Speech sequence) must not tell twice.
  const endsAfterErr: string[] = [];
  const s3 = dev.voice("ko-KR", () => {}, (w) => endsAfterErr.push(w));
  expect(s3.here).toBe(true);
  rec.onerror?.({ error: "not-allowed" });
  rec.onend?.();
  expect(endsAfterErr).toEqual(["not_allowed"]);

  // End-to-end with real on_the_way tool: browser stops on its own -> listening becomes false, heard text stays!
  const b = await bench({ kinds: [onTheWayKind], faces: [onTheWayFace], device: { ...dev, notices: [], copied: [] } });
  const t = await b.tool(MIRA, { student: MIRA, day: TODAY });
  await until(() => t.job.ready);
  expect(t.press("voice:start")).toBe("");
  expect(t.press("voice:confirm")).toBe("");
  expect(otwModel(t.job).voice.listening).toBe(true);
  rec.onresult?.({ resultIndex: 0, results: [Object.assign([{ transcript: "숙제 양 줄이기" }], { isFinal: true })] });
  expect(otwModel(t.job).text).toBe("숙제 양 줄이기");
  // Browser stops listening by itself (no error, no stop click):
  rec.onend?.();
  expect(otwModel(t.job).voice.listening).toBe(false);
  expect(otwModel(t.job).text).toBe("숙제 양 줄이기");
  b.desk.close();
});

// ===========================================================================================================
// Claim 4: Phone viewport resizes layout above virtual keyboard (interactive-widget=resizes-content)
// ===========================================================================================================
test("K22.4 screen/index.html viewport sets interactive-widget=resizes-content so the foot stays above the phone keyboard", () => {
  const html = readFileSync(join(import.meta.dir, "../index.html"), "utf8");
  const viewport = /<meta\s+name="viewport"\s+content="([^"]+)"/i.exec(html)?.[1] ?? "";
  expect(viewport.split(",").map((s) => s.trim())).toContain("interactive-widget=resizes-content");
});
