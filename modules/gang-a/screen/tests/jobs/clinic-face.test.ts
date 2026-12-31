/** The face of `clinic`: what lies on the sheet, the six seconds of a choice, the print that follows it, and where the picture of a problem ends. */
import { expect, test } from "bun:test";
import { PUPILS, itemKey } from "../../../contract/invented/class.ts";
import clinicKind from "../../../contract/job/kinds/clinic.ts";
import { paperKey } from "../../../contract/keys.ts";
import type { Press } from "../../../contract/messages/press.ts";
import clinicFace from "../../jobs/clinic.ts";
import { cutAt } from "../../jobs/model/clinic-cut.ts";
import { model, type ClinicModel } from "../../jobs/model/clinic.ts";
import { bench, text, until, wait, type Bench, type Tool } from "./open.ts";

const MIRA = PUPILS.mira.key, TODAY = "2027-01-11";
type Chooser = Extract<ClinicModel, { is: "chooser" }>;
async function open(input: Record<string, unknown> = {}): Promise<{ b: Bench; t: Tool; m: () => Chooser; sent: (what: string) => number; order: () => string[] }> {
  const b = await bench({ faces: [clinicFace], kinds: [clinicKind] });
  b.page.jobs.open("clinic");
  const t = await b.tool(MIRA, { student: MIRA, day: TODAY, ...input });
  await until(() => t.job.ready);
  return {
    b, t,
    m: () => { const x = model(t.job); if (x?.is !== "chooser") throw new Error(`not the chooser: ${x?.is}`); return x; },
    sent: (what) => b.sent.filter((p) => p.do === what).length,
    order: () => t.drawn().filter((n) => n.tag === "li" && /^q( |$)/.test(String(n.props.class))).map((n) => String(n.props.key)),
  };
}
const keyOf = (t: Tool, id: string) => t.drawn().find((n) => n.props["data-press"] === id);
const main = (t: Tool): string => String(t.drawn().find((n) => /\bmain\b/.test(String(n.props.class ?? "")) && n.tag === "button")?.props["data-press"] ?? "");

test("a choice rests six seconds: nothing goes out, the sheet says so, and it comes back whole with what he had struck out", async () => {
  const { b, t, m, sent } = await open();
  expect(t.press(`take:${itemKey(4)}`)).toBe("");
  await until(() => t.job.ready);
  const before = m().items!.count;
  expect(main(t)).toBe("take-clinic");
  expect(t.press("take-clinic")).toBe("");
  await wait(40);
  expect(sent("choose_clinic")).toBe(0);
  expect(m().moment?.count).toBe(before);
  expect(main(t)).toBe("print-now");
  expect(t.says()).not.toContain(b.desk.word("clinic.says_not_printed"));
  expect(t.press("choice-back")).toBe("");
  await wait(20);
  expect(m().moment).toBeNull();
  expect(m().items!.droppedSet.has(itemKey(4))).toBe(true);
  expect(m().items!.count).toBe(before);
  expect(main(t)).toBe("take-clinic");
  b.desk.flushMoments();
  await wait(20);
  expect(sent("choose_clinic")).toBe(0);
  b.desk.close();
});

test("a stroke while the choice rests amends it: one choice goes out, with the problems as they stand on the sheet, and taken back it keeps the stroke", async () => {
  const { b, t, m, sent } = await open();
  const before = m().items!.count, choices = (): Extract<Press, { do: "choose_clinic" }>[] => b.sent.filter((p) => p.do === "choose_clinic");
  expect(t.press("take-clinic")).toBe("");
  const first = t.job.tap;
  await wait(20);
  expect(t.press(`take:${itemKey(5)}`)).toBe("");
  // At once, without waiting for a new draft: it rests again, under a new tap, with its six seconds from now.
  expect(m().moment?.count).toBe(before - 1);
  expect(t.job.tap).not.toBe(first);
  expect(b.desk.outbox.inMoment(t.job.tap)).toBe(true);
  expect(t.press(`take:${itemKey(4)}`)).toBe("");
  expect(t.press(`take:${itemKey(4)}`)).toBe("");
  expect(m().moment?.count).toBe(before - 1);
  expect(sent("choose_clinic")).toBe(0);
  // Taken back, the stroke that he made in between stays.
  expect(t.press("choice-back")).toBe("");
  await until(() => t.job.ready);
  expect(m().moment).toBeNull();
  expect(m().items!.droppedSet.has(itemKey(5))).toBe(true);
  expect(t.press("take-clinic")).toBe("");
  expect(t.press(`take:${itemKey(4)}`)).toBe("");
  b.desk.flushMoments();
  await until(() => sent("choose_clinic") > 0);
  await wait(40);
  expect(choices().length).toBe(1);
  expect(choices()[0]!.items).not.toContain(itemKey(5));
  expect(choices()[0]!.items).not.toContain(itemKey(4));
  expect([...choices()[0]!.dropped].sort()).toEqual([itemKey(4), itemKey(5)].sort());
  const id = paperKey(choices()[0]!.tap);
  await until(() => t.off(`print-paper:${id}`) !== "not there", "the stored paper");
  b.desk.close();
});

test("closed while the amended choice rests, the choice stands and goes out; with every problem struck out there is none", async () => {
  const x = await open();
  expect(x.t.press("take-clinic")).toBe("");
  expect(x.t.press(`take:${itemKey(5)}`)).toBe("");
  x.b.desk.show(null);
  x.b.desk.flushMoments();
  await until(() => x.sent("choose_clinic") === 1);
  expect(JSON.stringify(x.b.sent.find((p) => p.do === "choose_clinic"))).toContain(itemKey(5)); // among the dropped
  x.b.desk.close();
  const y = await open();
  const all = y.order();
  expect(y.t.press("take-clinic")).toBe("");
  for (const k of all) expect(y.t.press(`take:${k}`)).toBe("");
  expect(y.m().moment).toBeNull();
  y.b.desk.flushMoments();
  await wait(30);
  expect(y.sent("choose_clinic")).toBe(0);
  expect(y.t.off("take-clinic")).toBeDefined();
  y.b.desk.close();
});

test("the place where he settled takes no press for a second and a half, then it prints", async () => {
  const { b, t } = await open();
  expect(main(t)).toBe("take-clinic");
  expect(t.press("take-clinic")).toBe("");
  b.clock.ms += 1_400;
  expect(main(t)).toBe("print-now");
  expect(t.off("print-now")).toBeDefined();
  expect(text(keyOf(t, "print-now"))).toContain(b.desk.word("clinic.settled"));
  expect(t.off("choice-back")).toBeUndefined(); // the way back is free from the beginning, at another place
  b.clock.ms += 200;
  expect(t.off("print-now")).toBeUndefined();
  expect(text(keyOf(t, "print-now"))).toContain(b.desk.word("clinic.go_print"));
  b.desk.close();
});

test("a fresh stroke keeps the height of its problem; the same place takes it back", async () => {
  const { b, t, order } = await open();
  const [one] = order(), li = (): string => String(t.drawn().find((n) => n.tag === "li" && n.props.key === one)?.props.class);
  expect(t.press(`take:${one}`)).toBe("");
  expect(li()).toBe("q out fresh");
  expect(t.press(`take:${one}`)).toBe("");
  expect(li()).toBe("q");
  b.desk.close();
});

test("print during the six seconds: the choice goes out at once and only once, and the print of that very paper opens", async () => {
  const { b, t, sent } = await open();
  expect(t.press("take-clinic")).toBe("");
  await wait(20);
  b.clock.ms += 1_500; // the key has come up again
  const printed: unknown[] = [];
  const openJob = b.desk.openJob.bind(b.desk);
  b.desk.openJob = (async (...a: Parameters<typeof openJob>) => { printed.push(a); return undefined; }) as unknown as typeof openJob;
  expect(t.press("print-now")).toBe("");
  await until(() => { t.drawn(); return printed.length > 0; }, "the print opens");
  await wait(40); t.drawn();
  expect(sent("choose_clinic")).toBe(1);
  expect(printed.length).toBe(1);
  const tap = b.sent.find((p) => p.do === "choose_clinic")!.tap;
  expect(JSON.stringify(printed[0])).toContain(paperKey(tap));
  b.desk.close();
});

test("the sheet keeps its order: struck out before or after the choice, a problem stays where the pencil went through it", async () => {
  const { b, t, order, sent } = await open();
  const lay = order();
  expect(lay.length).toBeGreaterThan(2);
  expect(t.press(`take:${lay[0]}`)).toBe("");
  await until(() => t.job.ready);
  expect(order()).toEqual(lay);
  expect(t.press("take-clinic")).toBe("");
  b.desk.flushMoments();
  await until(() => sent("choose_clinic") === 1);
  const id = paperKey(b.sent.find((p) => p.do === "choose_clinic")!.tap);
  await until(() => t.off(`take-out:${id}:${lay[1]}`) === undefined, "the stored paper");
  expect(order()).toEqual(lay);
  // On a stored paper the stroke is drawn at once and says that it is not stored yet.
  const li = (key: string): string => String(t.drawn().find((n) => n.tag === "li" && n.props.key === key)?.props.class);
  expect(t.press(`take-out:${id}:${lay[1]}`)).toBe("");
  expect(li(lay[1]!)).toBe("q out fresh laid");
  // The same place takes it back also while the first stroke is still on its way; what goes out in the end is what he sees.
  expect(t.press(`take-out:${id}:${lay[1]}`)).toBe("");
  expect(li(lay[1]!)).not.toContain("out");
  expect(t.press(`take-out:${id}:${lay[2]}`)).toBe("");
  await until(() => { t.drawn(); return sent("take_out") === 2 && li(lay[2]!) === "q out fresh"; }, "read back");
  const last = b.sent.findLast((p) => p.do === "take_out") as Extract<Press, { do: "take_out" }>;
  expect([...last.dropped].sort()).toEqual([lay[0]!, lay[2]!].sort());
  expect(order()).toEqual(lay);
  b.desk.close();
});

test("\"Stored\" is said of the paper that was stored, and no more when he begins to change it", async () => {
  const { b, t, sent } = await open();
  expect(t.press("take-clinic")).toBe("");
  b.desk.flushMoments();
  await until(() => sent("choose_clinic") === 1);
  const id = paperKey(b.sent[0]!.tap);
  await until(() => t.off(`change-clinic:${id}`) === undefined, "change key");
  expect(main(t)).toBe(`print-paper:${id}`);
  expect(t.press(`change-clinic:${id}`)).toBe("");
  await until(() => t.job.ready);
  expect(t.job.tap).toBe("");
  const m = model(t.job);
  expect(m?.is === "chooser" && m.replacing).toBe(true);
  b.desk.close();
});

test("older clinics lie behind their own tab with their own keys; while they lie in front the foot settles nothing of today", async () => {
  const { b, t } = await open();
  expect(keyOf(t, "print-paper:c-inv-made")).toBeUndefined();
  expect(text(keyOf(t, "behind"))).toMatch(/\d/);
  expect(t.press("behind")).toBe("");
  expect(t.off("print-paper:c-inv-made")).toBeUndefined();
  expect(keyOf(t, "take-clinic")).toBeUndefined();
  expect(t.press("tray:wrong_items")).toBe("");
  expect(keyOf(t, "take-clinic")).toBeDefined();
  b.desk.close();
});

test("every sheet has the same tab with the same number, and the warning behind it says that number too", async () => {
  const { b, t } = await open();
  for (const sheet of ["tray:similar_items", "tray:retest", "weak_concept", "tray:wrong_items"]) {
    if (sheet !== "tray:wrong_items") expect([sheet, t.press(sheet)]).toEqual([sheet, ""]); else t.press(sheet);
    await until(() => t.job.ready);
    expect([sheet, text(keyOf(t, "behind")).trim()]).toEqual([sheet, b.desk.word("clinic.unfinished_n", { n: 2 })]);
    expect(t.says()).not.toContain(b.desk.word("clinic.waiting_warn", { n: 2 }));
    expect(t.press("behind")).toBe("");
    expect(t.drawn().filter((n) => String(n.props.class ?? "").startsWith("clinic-older st-")).length).toBe(2);
    expect(t.says()).toContain(b.desk.word("clinic.waiting_warn", { n: 2 }));
    expect(t.press("behind")).toBe("");
  }
  b.desk.close();
});

test("one more like this: only this problem gets another beside it, the others keep their column, and it goes out with the paper", async () => {
  const { b, t, order, sent } = await open();
  expect(t.press("tray:similar_items")).toBe("");
  await until(() => t.job.ready);
  const columns = (): string[][] => t.drawn().filter((n) => n.tag === "ul" && /^col/.test(String(n.props.key))).map((u) => u.children.map((x) => String((x as { props: { key: string } }).props.key)));
  const was = order(), at = columns(), one = was[0]!;
  expect(t.press(`more:${one}`)).toBe("");
  await until(() => t.job.ready);
  const now = order(), added = now.filter((x) => !was.includes(x));
  expect(added.length).toBe(1);
  expect(now.indexOf(added[0]!)).toBe(1); // right below the one that it is like
  expect(columns().map((c) => c.filter((x) => x !== added[0]))).toEqual(at);
  expect(t.press("take-clinic")).toBe("");
  b.desk.flushMoments();
  await until(() => sent("choose_clinic") === 1);
  expect((b.sent.find((p) => p.do === "choose_clinic") as Extract<Press, { do: "choose_clinic" }>).items).toEqual(now);
  b.desk.close();
});

test("opened on one paper, there is a way to today's problems of this pupil", async () => {
  const { b, t } = await open({ paper: "c-inv-made" });
  expect(main(t)).toBe("print-paper:c-inv-made");
  expect(keyOf(t, "fresh-clinic")).toBeDefined();
  b.desk.close();
});

test("two gates for a paper of the house, five for what goes to the learning system", async () => {
  const a = await open();
  expect(clinicFace.gates!(a.t.job)?.length).toBe(2);
  a.b.desk.close();
  const l = await open({ paper: "c-try" });
  expect(clinicFace.gates!(l.t.job)?.length).toBe(5);
  l.b.desk.close();
});

// ---- Where the picture ends -------------------------------------------------------------------------------------------

type Ink = "black" | "blue" | "soft" | "none";
const INK: Record<Ink, readonly number[]> = { black: [0, 0, 0, 255], blue: [0, 0, 255, 255], soft: [128, 128, 255, 255], none: [255, 255, 255, 255] };
/** A picture four points wide, made of bands of rows. */
function picture(...bands: [Ink, number][]): { px: number[]; h: number } {
  const px: number[] = []; let h = 0;
  for (const [ink, rows] of bands) for (let y = 0; y < rows; y++, h++) px.push(...INK.none, ...INK[ink], ...INK.none, ...INK.none);
  return { px, h };
}
test("the picture of a problem ends where only blue follows; black ink is never cut away", () => {
  const cut = (...bands: [Ink, number][]): number => { const p = picture(...bands); return cutAt(p.px, 4, p.h); };
  expect(cut(["black", 40], ["none", 20], ["blue", 30])).toBe(40); // problem, then the answer
  expect(cut(["black", 40], ["none", 20], ["soft", 30])).toBe(40); // the soft edge of blue letters is blue
  expect(cut(["black", 40], ["none", 20], ["blue", 30], ["none", 20], ["black", 5], ["none", 20], ["blue", 9])).toBe(115); // black below blue: shown rather than lost
  expect(cut(["black", 40], ["none", 5], ["blue", 10], ["none", 20], ["blue", 30])).toBe(55); // a blue figure that hangs on the problem
  expect(cut(["black", 40], ["none", 25])).toBe(65); // no answer on it
  expect(cut(["blue", 40])).toBe(40); // nothing that prints: nothing is held back
  const clear = { px: Array.from({ length: 4 * 10 }, () => [0, 0, 0, 0]).flat(), h: 10 };
  expect(cutAt(clear.px, 4, 10)).toBe(10);
});

test("the sheet of a weak concept is of new problems, whichever tray lay in front before", async () => {
  const { b, t, sent } = await open();
  expect(t.press("weak_concept")).toBe("");
  await until(() => t.job.ready);
  expect(t.says()).not.toContain("오답 클리닉"); // "clinic of wrong items"
  expect(t.press("take-clinic")).toBe("");
  b.desk.flushMoments();
  await until(() => sent("choose_clinic") === 1);
  expect(b.sent.find((p) => p.do === "choose_clinic")).toMatchObject({ kind: "similar_items", occasion: "weak_concept" });
  b.desk.close();
});

test("a class can be walked: three pupils have wrong problems of their own", async () => {
  const { b } = await open();
  for (const [p, n] of [[PUPILS.mira, 4], [PUPILS.rigel, 3], [PUPILS.vega, 2]] as const) {
    const job = await b.desk.openJob("clinic", p.key, { student: p.key, day: TODAY });
    await until(() => job!.ready);
    const m = model(job!);
    expect([p.key, m?.is === "chooser" ? m.items?.count : m?.is]).toEqual([p.key, n]);
  }
  b.desk.close();
});
