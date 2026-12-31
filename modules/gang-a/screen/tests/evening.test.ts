/** Six pupils with six evenings: the home tells them apart without a press, and says nothing that the board does not say. */
import { afterEach, expect, test } from "bun:test";
import { madeUpDevice } from "../../contract/device/made-up.ts";
import { Desk } from "../desk.ts";
import { exampleOf, FACES } from "../faces.ts";
import { inventedBoard } from "../invented/make.ts";
import type { Pupil } from "../model.ts";
import { callsOf, isAt, lacksNext } from "../room/calls.ts";
import { doubtLine, doubtsOf, doubtsTold } from "../room/doubts.ts";
import { type Machine, machinesOf } from "../room/machines.ts";
import { InventedClass, sixEvenings } from "../transport/invented.ts";

const EVENING = Date.parse("2027-01-11T11:05:00Z");
let desk: Desk;
afterEach(() => { desk.close(); });
async function opened(): Promise<{ of: (name: string) => Pupil; all: Machine[] }> {
  desk = new Desk(new InventedClass(sixEvenings(inventedBoard()), exampleOf), madeUpDevice(), () => {}, () => EVENING); await desk.open();
  return { of: (name) => desk.pupils().find((p) => p.name.startsWith(name))!, all: machinesOf(desk, (k) => k) };
}
/** The same desk, showing the board that this device kept. */
const kept = (d: Desk): Desk => new Proxy(d, { get: (t, k) => { const v: unknown = k === "keptAt" ? "2027-01-11T11:00:00Z" : Reflect.get(t, k, t); return typeof v === "function" ? (v as (...x: unknown[]) => unknown).bind(t) : v; } });

test("each of six evenings calls for something else, in the order of the lesson, and whoever is away calls for nothing", async () => {
  const { of, all } = await opened(), kinds = (name: string): string => callsOf(desk, of(name), all).map((c) => c.kind).join();
  expect(desk.pupils().length).toBe(6);
  expect(Object.fromEntries(["Altair", "Deneb", "Mira", "Rigel", "Spica", "Vega"].map((n) => [n, kinds(n)]))).toEqual({ Altair: "homework_check", Deneb: "clinic,next_time", Mira: "", Rigel: "homework_check,marks", Spica: "next_time", Vega: "" });
});
test("until the homework check of a pupil is done, only the machine of the next homework says that there is none", async () => {
  const { all } = await opened(), next = all.find((m) => m.face.kind === "next_time")!;
  expect(next.waits.map((p) => p.name.split(" ")[0])).toEqual(["Altair", "Deneb", "Mira", "Rigel", "Spica"]);
});
test("on every machine a pupil has the same row, and the row says how far that one is", async () => {
  const { of, all } = await opened(), keys = desk.pupils().map((p) => p.key), row = (kind: string, name: string): string => all.find((m) => m.face.kind === kind)!.rows.find((r) => r.key === of(name).key)!.is;
  for (const m of all.filter((x) => x.thing.tells)) expect(m.rows.map((r) => r.key)).toEqual(keys);
  expect(["Altair", "Deneb", "Mira", "Spica", "Vega"].map((n) => row("homework_check", n))).toEqual(["waits", "done", "away", "", "done"]);
  expect(["Altair", "Deneb", "Vega"].map((n) => row("daily_record", n))).toEqual(["open", "written", "saved"]);
  expect(["Rigel", "Vega"].map((n) => row("marks", n))).toEqual(["waits", ""]);
  // What the label counts is what the front shows.
  const homework = all.find((m) => m.face.kind === "homework_check")!;
  expect([homework.shown.n, homework.waits.map((p) => p.name.split(" ")[0])]).toEqual([2, ["Altair", "Rigel"]]);
});
test("the board that this device kept has no homework and no record, so nothing is said of them", async () => {
  const { of } = await opened(), old = kept(desk), record = FACES.find((f) => f.kind === "daily_record")!;
  expect([lacksNext(desk, of("Spica")), lacksNext(old, of("Spica"))]).toEqual([true, false]);
  expect([isAt(desk, record, of("Spica"), 0), isAt(old, record, of("Spica"), 0)]).toEqual(["open", ""]);
});
test("a section called done that is in doubt takes the line of that pupil and of no other, and a board without that list says nothing", async () => {
  const { of } = await opened();
  expect(desk.pupils().filter((p) => doubtsOf(desk, p).length > 0).map((p) => p.name)).toEqual([of("Altair").name]);
  expect(doubtLine(desk, of("Altair"), 400)).toContain("1.1 Step 1");
  expect(doubtLine(desk, of("Altair"), 100)).toContain("1.1");
  expect(doubtsTold(desk, of("Altair"))[0]).toContain("5 of 8");
  delete desk.board!.doubts;
  expect(doubtLine(desk, of("Altair"), 400)).toBe("");
});
test("the second part has its own pupils, and the two samples of a job are no tools of his", async () => {
  await opened();
  expect(desk.pupilsIn(2).map((p) => p.name)).toEqual(["Lyra 라이라", "Orion 오리온"]);
  expect(FACES.map((f) => f.kind).filter((k) => /star|sky/.test(k))).toEqual([]);
});