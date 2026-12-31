/** Order K2 over page, service and runner: which books are read, and "Read today" within five minutes (R86). */
import { afterAll, afterEach, expect, setDefaultTimeout, test } from "bun:test";
import { BOOKS, PUPILS, TODAY } from "../../contract/invented/class.ts";
import { sweep } from "../../contract/job/scratch.ts";
import { storeRef } from "../../contract/keys.ts";
import { Both } from "./both.ts";

setDefaultTimeout(60_000);
const open: Both[] = [];
afterEach(async () => { for (const b of open.splice(0)) await b.close(); });
afterAll(sweep);
const { vega, rigel, mira } = PUPILS, MINUTE = 60_000;
const both = async (): Promise<Both> => { const b = new Both(); open.push(b); b.results = true; b.tests = []; return await b.open(); };
const read = async (b: Both, again = false): Promise<void> => { await b.ask("/api/read", { student: vega.key, ...(again ? { again: true } : {}) }); };
async function settled(b: Both, student: string = vega.key, since = 0): Promise<void> {
  for (let n = 0; n < 400; n++) { const r = (await b.board()).results.find((x) => x.student === student); if (r && r.code === undefined && Date.parse(r.at) >= since) return; await b.live(3); await Bun.sleep(2); }
  throw new Error("it was not read");
}

test("R86 the sections are read of the books of student_book; a binding alone reads nothing", async () => {
  const b = await both(), him = storeRef("student", vega.key);
  // The pupils of the lesson part are read as it begins; all of them first, so that nothing else is on its way.
  await b.board();
  for (const p of [vega, rigel, mira]) await settled(b, p.key);
  const act = (tap: string, action_type: string, parameters: Record<string, unknown>): void => expect(b.store.write({ request_id: tap, actions: [{ request_id: "1", action_type, parameters }] }, b.utc)).toMatchObject({ ok: true });
  const books = async (): Promise<number> => { const from = b.asked.length; b.now += 10 * MINUTE; const since = Math.floor(b.now / 1000) * 1000; await read(b); await settled(b, vega.key, since); return b.asked.slice(from).filter((a) => /(^|[ =])771( |$)/.test(a.join(" "))).length; };
  act("k2-bind", "bind_textbook", { binding: storeRef("textbook_binding", `${vega.key}|771`), student: him, book_no: "771", course_key: BOOKS[1].course, book_label: BOOKS[1].title, status: "active" });
  expect(await books()).toBe(0);
  act("k2-give", "give_book", { this: storeRef("student_book", `${vega.key}|ZZ02`), student: him, edition: storeRef("book_edition", "ZZ02"), role: "review", from_on: TODAY });
  expect(await books()).toBe(1);
});

test("R86 'Read today' reads although five minutes have not passed; opening him again does not", async () => {
  const b = await both();
  // The pupils of the lesson part are read as it begins; all of them first, so that nothing else is on its way.
  await b.board();
  for (const p of [vega, rigel, mira]) await settled(b, p.key);
  const n = b.asked.length;
  await read(b); await b.live(60);
  expect(b.asked.length).toBe(n);
  await read(b, true);
  for (let i = 0; i < 40 && b.asked.length === n; i++) await b.live(60);
  expect(b.asked.length).toBeGreaterThan(n);
});
