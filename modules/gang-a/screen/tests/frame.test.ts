import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { view } from "../../contract/messages/api.ts";
import { draftOf } from "../../contract/job/drawn.ts";
import { jobOf } from "../../contract/job/registry.ts";
import { UNBUILT } from "../../contract/job/unbuilt.ts";
import { JOB_KINDS } from "../../contract/vocabulary.ts";
import { madeUpDevice } from "../../contract/device/made-up.ts";
import { Desk } from "../desk.ts";
import type { Node0 } from "../dom.ts";
import { exampleOf, FACES } from "../faces.ts";
import { roomOf, shelf, type Face } from "../frame.ts";
import { inventedBoard } from "../invented/make.ts";
import { InventedClass } from "../transport/invented.ts";
import { unitPlate } from "../views/plate.ts";
import { drawer, glance } from "../views/rest.ts";
import type { OpenJob } from "../job.ts";
import type { View } from "../../contract/messages/api.ts";
import { layoutOf } from "../layout.ts";

const all = (n: unknown): Node0[] => (Array.isArray(n) ? n.flatMap(all) : typeof n === "object" && n !== null && "tag" in n ? [n as Node0, ...all((n as Node0).children)] : []);
const text = (n: unknown): string => (Array.isArray(n) ? n.map(text).join(" ") : typeof n === "string" ? n : typeof n === "object" && n !== null && "children" in n ? text((n as Node0).children) : "");
/** The drawer of a tool, with this view in it. */
const opened = async (desk: Desk, f: Face, view: View, example: boolean): Promise<unknown> => {
  desk.transport.job = () => Promise.resolve({ view, example });
  desk.faces = [f]; await desk.openJob(f.kind, desk.pupils()[0]!.key, {});
  (desk.sheet as unknown as { job: OpenJob }).job.saw(view.pages.flatMap((p) => p.blocks).map((_, i) => i));
  return drawer(desk, layoutOf({ width: 1280, height: 800, fold: "flat" }, { text_px: 18, parts_scale: 1, pupils: 3 }));
};
const mains = (n: unknown): Node0[] => all(n).filter((x) => String(x.props["data-press"]).startsWith("does:"));
const open = async (): Promise<Desk> => { const d = new Desk(new InventedClass(inventedBoard(), exampleOf), madeUpDevice(), () => {}); await d.open(); return d; };

test("F1 every job of the contract that is built hangs in the frame and shows its own view", async () => {
  const desk = await open(), p = desk.pupils()[0]!;
  expect(FACES.map((f) => f.kind)).toEqual(JOB_KINDS.filter((k) => !UNBUILT.includes(k)));
  // Each at its place: with the pupil, or for the whole class.
  expect([shelf(desk, p, FACES), shelf(desk, null, FACES)].map((x) => all(x).filter((n) => n.tag === "button").length)).toEqual([FACES.filter((f) => f.of !== "class").length, FACES.filter((f) => f.of === "class" || f.of === "both").length]);
  for (const f of FACES) {
    const shown = exampleOf(f.kind);
    view.parse(shown.view);
    const drawn = await opened(desk, f, shown.view, true);
    expect(mains(drawn).map((n) => n.props["data-press"])).toEqual(shown.view.presses.map((p) => `does:${p.word}`));
    expect(text(drawn)).toContain("An example, not this pupil");
  }
});

(UNBUILT.length > 0 ? test.failing : test)("F1 the kinds that have only their name yet hang in the frame too, each with its sign (part 3 the faces, their own parts the views)", () => {
  expect(FACES.map((f) => f.kind)).toEqual([...JOB_KINDS]);
  expect(FACES.filter((f) => !f.sign).map((f) => f.kind)).toEqual([]);
});

test("F2 the frame names no job, and one that does not exist yet hangs in it all the same", async () => {
  for (const file of ["frame.ts", "job.ts", "stand.ts", "views/foot.ts", "views/drawer.ts"]) {
    const frame = readFileSync(join(import.meta.dir, "..", file), "utf8");
    expect([file, JOB_KINDS.filter((k) => new RegExp(`["'\`]${k}["'\`]`).test(frame))]).toEqual([file, []]);
  }
  const desk = await open(), p = desk.pupils().find((x) => x.name.startsWith("Vega"))!;
  let pressed = 0;
  const made: Face = { kind: "moon_phase", waits: (r) => r.part === "homework", input: () => ({}), presses: { look: () => { pressed++; } } };
  const machine = all(shelf(desk, p, [made])).find((n) => n.tag === "button")!;
  expect(machine.props["class"]).toBe("machine waits");
  const v = { title: "t", pages: [{ blocks: [{ is: "meter" as const, word: "total", n: 1, of: 2 }] }], presses: [{ word: "look", does: "look" }, { word: "save", does: "save" }] };
  const [go, off] = mains(await opened(desk, made, v, false));
  go!.props.press!(); off!.props.press!();
  expect([pressed, off!.props["aria-disabled"]]).toEqual([1, "true"]);
});

test("F3 a count on a plate is never a bare figure, for that is an item", async () => {
  const desk = await open(), p = desk.pupils().find((x) => x.count > 1)!, unit = p.units.find((u) => u.count > 1)!;
  const words = (n: unknown): string => text(n).replace(/\s+/g, " ").trim();
  expect(words(unitPlate(desk, "unit:x", [unit], unit.count, unit.days, true, () => {}))).toBe(`${unit.count} open +${unit.count}`);
  expect(words(glance(desk, p, "#bfe3fa"))).toContain(`${p.count} open`);
});

test("R54 the room of a field is counted as its block says: in bytes as the store does, in width only where the LMS sets the limit", () => {
  const text = "소수 ab"; // reading: prime numbers ab
  expect([roomOf(text, 8000), roomOf(text, 400), roomOf(text, 400, "width"), roomOf(text, 8000, "width")]).toEqual([{ n: 9, of: 8000 }, { n: 9, of: 400 }, { n: 7, of: 400 }, { n: 7, of: 8000 }]);
  // Each field of the built jobs that has a limit says which it is: the record goes to the LMS, a counselling stays with us.
  const counts = (kind: "daily_record" | "counselling") => { const j = jobOf(kind)!, fx = j.fixtures.ok; return [...new Set(j.view(draftOf(j, fx.input, fx.facts, fx.edits) as never, "pc").pages.flatMap((p) => p.blocks).flatMap((b) => (b.is === "edit" && b.limit !== undefined ? [b.counts ?? "bytes"] : [])))]; };
  expect([counts("daily_record"), counts("counselling")]).toEqual([["width"], ["bytes"]]);
});
