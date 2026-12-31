/** Order K2 on the page: a face on both benches, a decision in words, and answers that leave with the drawer. */
import { expect, test } from "bun:test";
import { PUPILS } from "../../contract/invented/class.ts";
import { lineText, shelf, type Face } from "../frame.ts";
import { TYPING_MS } from "../job.ts";
import { all, bench, until } from "./jobs/open.ts";

const { vega: VEGA } = PUPILS;

test("R87 a face of both benches hangs on the pupil's plate and on the bench of the class", async () => {
  const card: Face = { kind: "pupil_card", of: "both", waits: () => false, input: (p) => (p ? { student: p.key } : {}) }, b = await bench({ faces: [card] });
  const keys = (p: Parameters<typeof shelf>[1]) => all(shelf(b.desk, p, [card])).filter((n) => n.props["data-press"] === (p ? `job:pupil_card:${p.key}` : "job:pupil_card")).length;
  expect([keys(b.desk.pupils()[0]!), keys(null), b.desk.hasClassTools]).toEqual([1, 1, true]);
  b.desk.close();
});

test("R11 a decision stands in his words, and a choice without a word is said to be unknown, not left out", async () => {
  const b = await bench();
  expect([lineText(b.desk, { text: "", kind: "judge_section", choice: "done" }), lineText(b.desk, { text: "", kind: "choose_next", choice: "ZZ01|21" }), lineText(b.desk, { text: "as written" })]).toEqual(["Section: Done", "What is next: not known", "as written"]);
  b.desk.close();
});

test("R81 what may stand on the screen only is gone when the drawer closes; anything else stays", async () => {
  const b = await bench(), real = b.page.job.bind(b.page), subject = VEGA.key, input = { student: subject };
  for (const screen_only of [false, true]) {
    b.page.job = async (kind, ask) => { const shown = await real(kind, ask); return { ...shown, example: false, answer: { job: kind, view: shown.view, digest: "", base: "", content: {}, recipient: "", ...(screen_only ? { screen_only: true as const } : {}) } }; };
    const job = (await b.desk.openJob("homework_check", subject, { ...input, screen_only }))!;
    await until(() => job.shown !== null);
    job.saw(job.shown!.view.pages.flatMap((p) => p.blocks).map((_, i) => i));
    b.desk.show(null);
    expect([screen_only, job.shown === null]).toEqual([screen_only, screen_only]);
    await b.desk.openJob("homework_check", subject, { ...input, screen_only });
    // What was in sight is gone with what was shown: he looks at it again.
    expect([screen_only, job.seenWhole]).toEqual([screen_only, !screen_only]);
    b.desk.show(null);
  }
  b.desk.close();
});

test("R81 a drawer that closes before the first answer asks for nothing more", async () => {
  const b = await bench(), real = b.page.job.bind(b.page), first = Promise.withResolvers<void>();
  let calls = 0;
  b.page.job = async (kind, ask) => { calls++; await first.promise; return real(kind, ask); };
  const opened = b.desk.openJob("homework_check", VEGA.key, { student: VEGA.key }), job = [...b.desk.jobs.values()][0]!;
  job.set({}, true);
  b.desk.show(null);
  first.resolve(); await opened; await new Promise((r) => setTimeout(r, TYPING_MS + 100));
  expect([calls, job.shown]).toEqual([1, null]);
  b.desk.close();
});
