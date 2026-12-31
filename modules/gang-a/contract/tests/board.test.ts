/** What a page that is opened later must read from the board: who is not here, the excuse that can be taken back, and his word before the present one. */
import { afterAll, expect, test } from "bun:test";
import { HOMEWORK, PUPIL_LIST, PUPILS, TODAY } from "../invented/class.ts";
import type { PlannedPress } from "../invented/day.ts";
import { sweep } from "../job/scratch.ts";
import type { BoardRow } from "../schema/functions.ts";
import { Rig } from "./rig.ts";

afterAll(sweep);
const SAID = { proposal_by: "nobody", seen: [], options: ["done", "open"], blind: false, on_paper_first: false, expected: "not missed later", check_on: "2027-02-22" };
const { vega } = PUPILS;
const rows = (r: Rig, student: string, part: string, today = TODAY): BoardRow[] => (r.store.fn("sql_board", { students: [student], today, recent: "2027-01-04" }) as BoardRow[]).filter((x) => x.part === part);
const send = (r: Rig, p: Record<string, unknown>, sees: readonly string[]): string => { const a = r.send({ device: "pc", ...p } as unknown as PlannedPress, sees); return "code" in a ? a.code : a.is; };

test("R42 the board names the finished word that the present one corrected; a slip taken back to open work was no word", () => {
  const r = new Rig(), who = PUPIL_LIST.map((p) => p.key).find((k) => rows(r, k, "item").length === 0 && rows(r, k, "section").some((x) => x.state === "open"))!, key = rows(r, who, "section").find((x) => x.state === "open")!.key, now = (): BoardRow => rows(r, who, "section").find((x) => x.key === key)!;
  let n = 0;
  const says = (verdict: string, correction?: string): [string, string, string] => {
    const by = now().text, a = send(r, { do: "judge_section", tap: `tap-was-${++n}`, section_state: key, verdict, on: TODAY, with_items: [], decided: { ...SAID, ...(by ? { supersedes: by, correction: correction ?? "new_fact" } : {}) } }, [`section_state:${key}`]);
    return [a, now().state, now().was];
  };
  expect(says("checked_on_paper")).toEqual(["kept", "checked_on_paper", ""]);
  expect(says("waived", "changed_mind")).toEqual(["kept", "waived", "checked_on_paper"]);
  expect(says("checked_on_paper", "typo")).toEqual(["kept", "checked_on_paper", "waived"]);
  expect(says("open", "typo")).toEqual(["kept", "open", ""]);
  // From open work onward he has learnt something: nothing finished stood there.
  expect(says("waived")).toEqual(["kept", "waived", ""]);
  expect(says("open", "changed_mind")).toEqual(["kept", "open", "waived"]);
});

test("R16 who is not here stands on the board with the reason, and the homework excused with it can be given back from a page opened later", () => {
  const r = new Rig(), homework = HOMEWORK.vega, record = `lesson_record:${vega.key}|${TODAY}`, given = (): string[] => rows(r, vega.key, "homework").map((x) => `${x.key} ${x.state}`), day = () => rows(r, vega.key, "record").filter((x) => x.day === TODAY).map((x) => [x.kind, x.text]);
  const before = given();
  expect(before).toContain(`${homework} given`);
  expect(send(r, { do: "not_here", tap: "tap-away-1", student: vega.key, day: TODAY, here: false, reason: "ill", homework }, [record, `homework:${homework}`])).toBe("kept");
  expect([day(), given().includes(`${homework} excused`)]).toEqual([[["N", "ill"]], true]);
  // The revision that the press must have seen is that of the row.
  expect(rows(r, vega.key, "homework").find((x) => x.key === homework)!.revision).toBe(r.store.get("homework", homework)!.revision);
  expect(rows(r, vega.key, "homework", "2027-01-12").some((x) => x.key === homework)).toBe(false);
  expect(send(r, { do: "not_here", tap: "tap-away-2", student: vega.key, day: TODAY, here: true, homework }, [record, `homework:${homework}`])).toBe("kept");
  expect([day(), given()]).toEqual([[["Y", ""]], before]);
});
