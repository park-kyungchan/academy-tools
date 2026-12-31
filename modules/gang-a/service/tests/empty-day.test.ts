/** A day on which nobody comes: what the service brings to the page then (specs/gang-a/screen.md, "A day without a lesson"). */
import { afterEach, expect, test } from "bun:test";
import { PUPILS, TODAY } from "../../contract/invented/class.ts";
import { storeRef } from "../../contract/keys.ts";
import type { Board } from "../../contract/messages/api.ts";
import { House, until } from "./house.ts";

let h: House;
afterEach(async () => { await h?.close(); });
const DAY_MIN = 24 * 60, today = async (part: 1 | 2): Promise<Board> => (await (await h.ask(`/api/board?part=${part}`)).json()) as Board;
const who = (b: Board): string[] => b.rows.filter((r) => r.part === "pupil").map((r) => r.student).sort();
const calendar = (day: string, kind: string, tap: string): void => { expect(h.behind.play.batch({ request_id: tap, actions: [{ action_type: "set_calendar_day", request_id: "1", parameters: { this: storeRef("calendar_day", `${day}|all`), day, kind, label: "Founding day" } }] }, "2027-01-10T08:00:00Z")).toMatchObject({ ok: true }); };

test("on a Sunday the board brings who comes next and their work, under the day of today, and asks the LMS for nobody by itself", async () => {
  const asked: string[] = [];
  h = new House(); h.min = -DAY_MIN;
  await h.open({ ops: { ...(await import("../jobs.ts")).nobodyAnswers, results: async (s: string) => { asked.push(s); throw new Error("nobody is asked on a Sunday"); } } as never });
  const [one, two] = await Promise.all([today(1), today(2)]), next = (one as any).next as { student: string; part: number; day: string }[];
  expect([one.day, one.rows.length > 0, next.map((x) => x.day).sort()[0]]).toEqual(["2027-01-10", true, TODAY]);
  // His bench has his work, as on the day itself.
  for (const [b, part] of [[one, 1], [two, 2]] as const) expect(who(b)).toEqual(next.filter((x) => x.day === TODAY && x.part === part).map((x) => x.student).sort());
  expect(one.rows.some((r) => r.part === "section" && r.student === PUPILS.mira.key)).toBe(true);
  await Bun.sleep(60); expect(asked).toEqual([]);
});

test("a day closed for all has no lesson, says why, and names the next one; opened again it is a lesson at once", async () => {
  h = new House(); h.min = 2 * DAY_MIN;
  await h.open();
  const b = await today(1), next = (b as any).next as { day: string }[];
  expect([b.day, next.some((x) => x.day === "2027-01-13"), next.some((x) => x.day === "2027-01-18")]).toEqual(["2027-01-13", false, true]);
  expect(b.days.filter((d) => d.day === "2027-01-13" && d.student === "").map((d) => [d.kind, d.label !== ""])).toEqual([["closed", true]]);
  const page = h.page(1); (page as any).day = null; await page.come();
  calendar("2027-01-13", "as_usual", "open-again");
  await until("the page is told who comes today", () => page.got.some((e) => e.is === "board" && ((e.board as any).next as { day: string }[]).some((x) => x.day === "2027-01-13")), 8000);
}, 20_000);

test("the calendar reaches over the five weeks that the page shows, with the reasons he used", async () => {
  h = await new House().open();
  calendar("2027-02-14", "closed", "far"); // a Sunday, 34 days after the Monday of this week
  const page = h.page(1); await page.come();
  await until("the board has it", () => page.got.some((e) => (e as any).days?.some((d: any) => d.day === "2027-02-14")), 8000);
  const b = (await today(1)) as any;
  expect(b.day_reasons).toContainEqual({ kind: "closed", label: "Founding day" });
}, 20_000);

test("on a lesson day nothing changes: the same pupils, and today is the next lesson", async () => {
  h = await new House().open();
  const b = await today(1), sits = (h.behind.play.fn("sql_lesson_part", { today: TODAY, weekday: "mon" }) as { student: string; part: number }[]).filter((x) => x.part === 1).map((x) => x.student).sort();
  expect([who(b), ((b as any).next as { day: string }[]).some((x) => x.day === TODAY)]).toEqual([sits, true]);
});
