/** The page goes between "Save" and its approval: nothing is sent for him later, and the next page says so. */
import { afterEach, expect, setDefaultTimeout, test } from "bun:test";
import { CHAIN_MS } from "../job.ts";
import { until, wait } from "./jobs/open.ts";
import { Room } from "./jobs/daily-record-day.ts";
import { quickPauses } from "./quick.ts";

quickPauses();
setDefaultTimeout(30_000);
let room: Room;
afterEach(async () => { await room?.close(); });
const approvals = (): number => room.sent.filter((p) => p.do === "approve_text").length;
const FILE = "unfinished_presses", noted = async (): Promise<boolean> => (await room.device.files.get(FILE)).here;
const untilNoted = async (is: boolean): Promise<void> => { for (let i = 0; i < 400; i++) { if ((await noted()) === is) return; await wait(10); } throw new Error(`never noted: ${is}`); };
/** A record that may be saved, with typing that is still only on the page. */
async function typed(): Promise<Awaited<ReturnType<Room["tool"]>>> {
  room = await new Room().open();
  const t = await room.tool();
  t.type("lessonMemo", "- last words");
  await until(() => t.job.ready && t.job.answer?.code !== "reading");
  return t;
}

test("shut before the approval went: the next page says it, the typing is kept, and nothing is approved", async () => {
  const t = await typed();
  expect(room.save(t)).toBe("");
  expect([t.job.chained, room.desk.unfinished, t.job.dirty, approvals()]).toEqual([true, true, true, 0]);
  await untilNoted(true);
  room.desk.close();
  const next = await room.page("ko");
  expect(next.line?.word).toBe("page_went_before");
  expect(next.word(next.line!.word, next.line!.fill)).toContain("창이 먼저 닫혔습니다");
  await until(() => room.record()?.["lesson_memo"] === "- last words");
  await wait(200);
  expect(approvals()).toBe(0);
  expect(await noted()).toBe(false);
  next.close();
  expect((await room.page()).line).toBeNull();
});

test("through: nothing is written down any more, the page may go, and the next one says nothing", async () => {
  const t = await typed();
  expect(room.save(t)).toBe("");
  await until(() => approvals() === 1 && !room.desk.unfinished, "approved", 8000);
  await untilNoted(false);
  room.desk.close();
  expect((await room.page()).line).toBeNull();
});

test("sent, and the page went before the answer: silent when the effect stands, spoken of when it does not", async () => {
  const t = await typed();
  expect(room.save(t)).toBe("");
  await until(() => approvals() === 1 && !room.desk.unfinished, "approved", 8000);
  await until(() => t.job.line !== undefined, "its effect is told", 8000);
  const effect = t.job.line!.effect;
  room.desk.close();
  for (const [key, word] of [[effect, undefined], ["effect-of-nobody", "page_went_before"]] as const) {
    await room.device.files.keep(FILE, new Blob([JSON.stringify([{ tool: "daily_record", pupil: t.job.pupil, effect: key }])]));
    const next = await room.page();
    expect(next.line?.word).toBe(word as string);
    next.close();
  }
});

/** Pressed, and the draft that "Save" waits for never comes: a service that starts anew tells nobody of it. */
async function unanswered(): Promise<Awaited<ReturnType<typeof typed>>> {
  const t = await typed();
  room.desk.transport.job = () => new Promise(() => {});
  expect(room.save(t)).toBe("");
  await until(() => !t.job.unkept, "the typing is kept");
  room.desk.show(null); room.desk.stale = true;
  expect([t.job.chained, room.desk.unfinished, room.desk.mayReload]).toEqual([true, true, false]);
  return t;
}
const free = (t: Awaited<ReturnType<typeof typed>>): boolean => !t.job.chained && !room.desk.unfinished && room.desk.mayReload;

test("the service starts anew in the middle: the line is back, the press is over, and the page may go and load itself anew", async () => {
  const t = await unanswered();
  room.desk.outbox.lost(); room.desk.outbox.wake();
  await until(() => free(t), "over", 5000);
  expect(approvals()).toBe(0);
});

test("no answer and no break of the line either: it is over after its minute, and says so", async () => {
  const real = globalThis.setTimeout;
  globalThis.setTimeout = Object.assign((f: () => void, ms?: number) => real(f, ms === CHAIN_MS ? 1500 : ms), real) as unknown as typeof setTimeout;
  try {
    const t = await unanswered();
    await until(() => free(t), "over", 5000);
    // Its own word: "the first part is saved" was not true of a record (save-says.test.ts).
    expect([t.job.stopped, t.job.cut, approvals()]).toEqual(["save_not_out", "no_answer_yet", 0]);
  } finally { globalThis.setTimeout = real; }
});
