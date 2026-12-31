/** An answer that takes its time: a pressed key says at once that it works and takes no second press; what is under way or kept already is no fault. */
import { afterEach, expect, test } from "bun:test";
import { JOBS } from "../../contract/job/registry.ts";
import type { Press } from "../../contract/messages/press.ts";
import type { BoardRow } from "../../contract/schema/functions.ts";
import { exampleOf, FACES } from "../faces.ts";
import type { Face } from "../frame.ts";
import { inventedBoard } from "../invented/make.ts";
import { opens } from "../room/machines.ts";
import { InventedClass, sixEvenings } from "../transport/invented.ts";
import { bench, type Bench, until, wait } from "./jobs/open.ts";
import { quickPauses } from "./quick.ts";

quickPauses();

const SLOW = 1200, /** Or, for a grade, that it is the one chosen: it lies there to be taken back for a moment. */ WORKS = /pressed_now|being kept|Pressed|is the grade now/i;
const PAPER = (day: string): BoardRow => ({ part: "paper", student: "p-invented-4", key: "c-try", revision: "act-000100#9", about: "", label: "DailyTest 1.1", state: "chosen", kind: "daily_test", day, n: 2, text: "", early: 0, copied: 0, was: "" });
let b: Bench | null = null;
afterEach(() => { b?.desk.close(); b = null; });
const mainOf = (drawn: () => { props: Record<string, unknown> }[]): string | undefined => { const k = drawn().find((n) => String(n.props["data-press"] ?? "").match(/^(does:|grade:3|keep:)/) && !n.props["aria-disabled"]); return k && String(k.props["data-press"]); };
/** The tool of this kind for the first pupil, or the class, for whom its key can be pressed. */
async function ready(face: Face): Promise<{ t: Awaited<ReturnType<Bench["tool"]>>; id: string } | null> {
  const from = sixEvenings(inventedBoard()); from.rows[1].push(PAPER(from.day));
  b = await bench({ faces: [face], page: new InventedClass(from, exampleOf, undefined, [...JOBS]) }); b.page.jobs.pace = 0;
  Object.defineProperty(b.desk, "gateOf", { value: () => ({ state: "open" }) });
  for (const p of [...(face.of === "class" ? [] : b.desk.pupils()), null]) {
    const input = opens(b.desk, face, p); if (input === null || input === undefined) continue;
    const t = await b.tool(p?.key ?? b.desk.classSubject, input as object); await until(() => t.job.ready || t.job.why !== "", "ready").catch(() => {}); if (!t.job.shown) continue;
    if (t.off("fill") !== "not there") { t.press("fill"); await until(() => t.job.ready, "filled"); }
    t.look(); const id = mainOf(t.drawn as never); if (id) return { t, id };
  }
  return null;
}
async function open(face: Face): Promise<Awaited<ReturnType<Bench["tool"]>> | null> {
  const from = sixEvenings(inventedBoard()); from.rows[1].push(PAPER(from.day));
  b = await bench({ faces: [face], page: new InventedClass(from, exampleOf, undefined, [...JOBS]) }); b.page.jobs.pace = 0; Object.defineProperty(b.desk, "gateOf", { value: () => ({ state: "open" }) });
  for (const p of [...(face.of === "class" ? [] : b.desk.pupils()), null]) { const input = opens(b.desk, face, p); if (input === null || input === undefined) continue; const t = await b.tool(p?.key ?? b.desk.classSubject, input as object); await until(() => t.job.ready || t.job.why !== "", "ready").catch(() => {}); if (t.job.shown || face.bare) { if (t.job.shown) t.look(); return t; } }
  return null;
}
const APPROVING = FACES.filter((f) => !["on_the_way"].includes(f.kind)), tried: string[] = [];
for (const face of APPROVING) test(`${face.kind}: its key works from the press on, and only once, while the answer takes more than a second`, async () => {
  const r = await ready(face); if (!r) return; tried.push(face.kind);
  const { t, id } = r, before = b!.sent.length; b!.page.line.slow = SLOW;
  expect(t.press(id)).toBe("");
  // The next drawing of the page, before anything has been answered.
  expect([face.kind, b!.sent.length - before, t.off(id) ?? "can be pressed"]).toEqual([face.kind, 0, expect.stringMatching(WORKS)]);
  expect([face.kind, t.stand().is, t.stand().says, t.stand().ball]).toEqual([face.kind, expect.any(String), expect.any(String), expect.stringMatching(/rolls|asks/)]);
  t.press(id); await wait(300); t.press(id); await wait(SLOW + 400);
  expect(b!.sent.length - before).toBeLessThanOrEqual(1);
}, 15_000);
test("the tools whose key the test above could press", () => { expect(tried).toEqual(expect.arrayContaining(["homework_check", "daily_record", "print", "alimtalk", "next_time", "marks"])); });

test("what waits already is a question in plain words and no fault, and the key goes on by his answer", async () => {
  const face = FACES.find((f) => f.kind === "print")!, r = (await ready(face))!, { t, id } = r, answer = b!.page.answer.bind(b!.page);
  b!.page.answer = (p: Press) => (p.do === "approve_text" || p.do === "request_effect" ? { is: "question", tap: p.tap, code: "slot_taken", now: [{ object: "effect:e-other", revision: "r1", label: "queued", at: "2027-01-11T09:20:00Z", device: "phone" }], choices: ["keep_theirs", "take_mine"] } as never : answer(p));
  t.press(id); await until(() => t.stand().is === "slot_taken", "slot_taken");
  expect([t.stand().ball, t.stand().says, t.stand().keys.map((k) => k.id)]).toEqual(["asks", b!.desk.word("slot_taken"), ["keep_theirs", "take_mine"]]);
  expect(t.says()).not.toMatch(/Not sent|Not saved/);
});
test("the same press kept a second time stands as kept, not as a fault", async () => {
  const face = FACES.find((f) => f.kind === "print")!, { t, id } = (await ready(face))!;
  b!.page.answer = (p: Press) => ({ is: "kept", tap: p.tap, again: true, seq: 7, revisions: {} }) as never;
  t.press(id); await until(() => !["pressed", "idle"].includes(t.stand().is), "answered");
  expect(t.stand().ball).not.toBe("fell"); expect(t.says()).not.toMatch(/Not sent|Not saved/);
});
/** Keys that a tool sends by itself, beside its main one: each kind once. */
const OWN: readonly (readonly [kind: string, key: RegExp])[] = [["homework_check", /^grade:2/], ["lesson_steps", /^step:/], ["book_report", /^br:recheck$/]];
for (const [kind, key] of OWN) test(`${kind}: its own key ${key.source} sends once, however often it is pressed`, async () => {
  const face = FACES.find((f) => f.kind === kind)!, t = (await open(face))!, sent: string[] = [], one = b!.page.press.bind(b!.page), many = b!.page.outbox.bind(b!.page);
  b!.page.press = (p) => { sent.push(p.tap); return one(p); }; b!.page.outbox = (p) => { sent.push(...p.map((x) => x.tap)); return many(p); }; b!.page.line.slow = 400;
  const id = t.drawn().map((n) => String(n.props["data-press"] ?? "")).find((x) => key.test(x))!;
  expect(t.press(id)).toBe(""); t.press(id); await wait(60); t.press(id); await wait(900);
  expect([kind, id, new Set(sent).size <= 1]).toEqual([kind, id, true]);
});
