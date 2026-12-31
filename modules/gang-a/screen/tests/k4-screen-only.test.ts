/** Order K4 item 6: Face.screenOnly edits leave the edits map when the drawer closes (R81). */
import { expect, test } from "bun:test";
import { PUPILS, TODAY } from "../../contract/invented/class.ts";
import { type Face } from "../frame.ts";
import { bench, wait } from "./jobs/open.ts";

test("R81 edits named in Face.screenOnly are dropped when the drawer closes, and other edits stay", async () => {
  const face: Face = {
    kind: "mark_try",
    screenOnly: ["answers_for"],
    waits: () => false,
    input: () => null,
  };
  const b = await bench({ faces: [face] });
  const asked: Record<string, unknown>[] = [];
  const origJob = b.page.job.bind(b.page);
  b.page.job = async (kind, req) => {
    if (kind === "mark_try") {
      asked.push({ ...(req?.edits ?? {}) });
      return {
        example: false,
        answer: {
          job: "mark_try",
          view: { title: "marks", pages: [{ blocks: [{ is: "text", word: "marks", text: "ok" }] }], presses: [] },
          digest: "0".repeat(64),
          base: "",
          content: {},
          recipient: "",
          saw: {},
        },
        view: { title: "marks", pages: [{ blocks: [{ is: "text", word: "marks", text: "ok" }] }], presses: [] },
      };
    }
    return origJob(kind, req);
  };
  const t = await b.tool(PUPILS.vega.key, { student: PUPILS.vega.key, day: TODAY });
  await wait(20);
  t.job.set({ answers_for: "paper-1", note: "keep me" });
  await wait(20);
  expect(t.job.edits).toEqual({ answers_for: "paper-1", note: "keep me" });
  b.desk.show(null);
  expect(t.job.edits).toEqual({ note: "keep me" });
  // Opening again asks without `answers_for`
  await b.desk.openJob("mark_try", PUPILS.vega.key, { student: PUPILS.vega.key, day: TODAY });
  await wait(20);
  expect(asked.at(-1)).toEqual({ note: "keep me" });
  b.desk.show(null);
});
