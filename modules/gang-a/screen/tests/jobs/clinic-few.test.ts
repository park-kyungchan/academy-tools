/** A clinic that begins with few: what is not chosen says so, one press adds it, and from there his choice is the whole list. */
import { expect, test } from "bun:test";
import { ITEM_TYPES, PUPILS, SITTINGS, itemKey } from "../../../contract/invented/class.ts";
import clinicKind from "../../../contract/job/kinds/clinic.ts";
import clinicFace from "../../jobs/clinic.ts";
import { model } from "../../jobs/model/clinic.ts";
import { bench, until } from "./open.ts";

const MIRA = PUPILS.mira.key, TODAY = "2027-01-11", NEW = SITTINGS.mira_new, MID = SITTINGS.mira_mid, OLD = SITTINGS.mira_old;
const rows = (sitting: string, taken_on: string, items: readonly number[], kind = "section"): unknown[] => items.map((n) => ({
  sitting, label: sitting, kind, taken_on, section: "ZZ01|11|1", answer: `a-${sitting}-${n}`, item: itemKey(n), item_type: ITEM_TYPES[0].key, state: "open", copied: 0, number: n, source: "lms",
  items_total: 20, items_wrong: items.length, grading: "graded", result: "wrong", item_label: "", type_label: "", difficulty: "2", form: "obj", section_title: "Step 1", course: "900000001001", book: "900000002001",
}));
// The papers are small in the invented class, so the newest test gets its items often enough to fill the sheet.
const many = [...rows(NEW, "2027-01-04", Array.from({ length: 14 }, (_, i) => i + 1)), ...rows(MID, "2026-12-21", [15, 16]), ...rows(OLD, "2026-11-30", [17]), ...rows("daily", "2027-01-06", [18], "daily_test")];
const kind = { ...clinicKind, derive: ((i, f, e) => clinicKind.derive(i, clinicKind.facts.parse({ ...(f as object), sources: many, unfinished: [], papers_open: [] }) as never, e)) as typeof clinicKind.derive };

test("the older tests stand beside, and one press adds one of them without losing or calling in another", async () => {
  const b = await bench({ faces: [clinicFace], kinds: [kind] });
  b.page.jobs.open("clinic");
  const t = await b.tool(MIRA, { student: MIRA, day: TODAY });
  await until(() => t.job.ready);
  const on = (): string[] => { const m = model(t.job); if (m?.is !== "chooser") throw new Error(`not the chooser: ${m?.is}`); return m.sources!.rows.filter((r) => r.button.pressed).map((r) => r.key).sort(); };
  const press = async (id: string): Promise<string[]> => { expect(t.press(id)).toBe(""); await until(() => t.job.ready); return on(); };
  expect(on()).toEqual([NEW]);
  expect(t.says()).toContain(b.desk.word("clinic.from_tests_of", { n: 1, all: 3 }));
  expect(t.press("from")).toBe("");
  expect(await press(`source:${OLD}`)).toEqual([NEW, OLD].sort());
  expect(await press("daily:daily")).toEqual([NEW, OLD, "daily"].sort());
  expect(await press(`source:${NEW}`)).toEqual([OLD, "daily"].sort());
  expect(await press(`source:${NEW}`)).toEqual([NEW, OLD, "daily"].sort());
  expect(await press(`source:${OLD}`)).toEqual([NEW, "daily"].sort());
  b.desk.close();
});

test("the one it began with, taken out and put back, leaves the others as they were", async () => {
  const b = await bench({ faces: [clinicFace], kinds: [kind] });
  b.page.jobs.open("clinic");
  const t = await b.tool(MIRA, { student: MIRA, day: TODAY });
  await until(() => t.job.ready);
  const on = (): string[] => { const m = model(t.job); return m?.is === "chooser" ? m.sources!.rows.filter((r) => r.button.pressed).map((r) => r.key) : ["not the chooser"]; };
  expect(t.press("from")).toBe("");
  expect(t.press(`source:${NEW}`)).toBe(""); await until(() => t.job.ready);
  expect(on()).toEqual([]);
  expect(t.press(`source:${NEW}`)).toBe(""); await until(() => t.job.ready);
  expect(on()).toEqual([NEW]);
  b.desk.close();
});
