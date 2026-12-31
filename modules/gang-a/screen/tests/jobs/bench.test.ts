import { expect, test } from "bun:test";
import { madeUpDevice } from "../../../contract/device/made-up.ts";
import { PUPILS } from "../../../contract/invented/class.ts";
import { layoutOf } from "../../layout.ts";
import { absent } from "../../views/absent.ts";
import { pupilPage } from "../../views/pupil.ts";
import { nextLesson, openDay, remindSlip, slips } from "../../views/remind.ts";
import { all, bench, text, until } from "./open.ts";

const { vega: VEGA, mira: MIRA } = PUPILS;
async function open(o: Parameters<typeof bench>[0] = {}) {
  const b = await bench(o), p = (key: string = VEGA.key) => b.desk.pupils().find((x) => x.key === key)!;
  const drawn = (key?: string) => all([absent(b.desk, p(key)), remindSlip(b.desk, p(key)), slips(b.desk, p(key))]), key = (id: string, of?: string) => drawn(of).find((n) => n.props["data-press"] === (id.startsWith("reminded:") ? id : `${id}:${of ?? VEGA.key}`));
  const tap = (id: string, of?: string): void => { const k = key(id, of); if (!k) throw new Error(`no key ${id}`); k.props.press!(); };
  return { ...b, p, drawn, key, tap, says: (of?: string) => text(drawn(of)).replace(/\s+/g, " ") };
}

test("Q16 'Not here' stands on every bench, with or without homework: two presses keep it, and 'Here' takes it back", async () => {
  const b = await open();
  for (const x of b.desk.pupils()) {
    const page = all(pupilPage(b.desk, x, layoutOf({ width: 1280, height: 800, fold: "flat" }, { text_px: 18, parts_scale: 1, pupils: 3 }), "#cccccc"));
    expect([x.name, page.some((n) => n.props["data-press"] === `not-here:${x.key}`), page.some((n) => n.props["data-press"] === `remind:${x.key}`)]).toEqual([x.name, true, true]);
  }
  b.tap("not-here"); expect(["ill", "said_today", "other"].every((r) => b.key(`absent:${r}`))).toBe(true);
  b.tap("absent:said_today"); await until(() => b.sent.length === 1);
  expect(b.sent[0]).toMatchObject({ do: "not_here", student: VEGA.key, day: b.desk.board!.day, here: false, reason: "said_today" });
  expect(b.says()).toContain("Not here Said today");
  await until(() => b.desk.outbox.count === 0); b.tap("here"); await until(() => b.sent.length === 2);
  expect(b.sent[1]).toMatchObject({ do: "not_here", here: true }); expect(b.sent[1]).not.toHaveProperty("reason");
  // The answer to "Here" comes after the press has gone: only then the key stands there again.
  await until(() => b.key("not-here") !== undefined, "the key is back"); b.desk.close();
});

test("Q16 a homework that is due goes with it, and comes back with him; one of a later day does not", async () => {
  const b = await open(), of = (due: string) => ({ part: "homework" as const, student: MIRA.key, key: `hw-${due}`, revision: "1", about: "", label: "Homework", state: "given", kind: "", day: due, n: 4, text: "", early: 0, copied: 0, was: "" });
  b.page.jobs.on.rows([of("2027-01-20")], []); await until(() => b.p(MIRA.key).rest.some((r) => r.key === "hw-2027-01-20"));
  const due = b.p(MIRA.key).rest.filter((r) => r.part === "homework" && r.day <= b.desk.board!.day)[0]?.key;
  b.tap("not-here", MIRA.key); b.tap("absent:ill", MIRA.key); await until(() => b.sent.length === 1);
  if (due) expect(b.sent[0]).toMatchObject({ homework: due }); else expect(b.sent[0]).not.toHaveProperty("homework");
  expect((b.sent[0] as { homework?: string }).homework).not.toBe("hw-2027-01-20");
  b.desk.close();
});

test("Q16 a page loaded again, or another device, still says who is not here and why, and 'Here' there gives the homework back", async () => {
  const b = await open(), hw = { part: "homework" as const, student: VEGA.key, key: "hw-due", revision: "1", about: "", label: "Homework", state: "given", kind: "", day: b.desk.board!.day, n: 4, text: "", early: 0, copied: 0, was: "" };
  b.page.jobs.on.rows([hw], []); await until(() => b.p().rest.some((r) => r.key === "hw-due"));
  // The one that his "Not here" excuses: the first that is due.
  const due = b.p().rest.find((r) => r.part === "homework")!.key;
  b.tap("not-here"); b.tap("absent:said_today"); await until(() => b.desk.outbox.count === 0); b.desk.close();
  const c = await open({ page: b.page });
  expect(c.says()).toContain("Not here Said today"); expect(c.says()).not.toContain("Not sent yet");
  // An excused homework waits for nobody.
  expect(c.p().rest.some((r) => r.key === due)).toBe(false);
  c.tap("here"); await until(() => c.sent.length === 1);
  expect(c.sent[0]).toMatchObject({ do: "not_here", here: true, homework: due }); expect((c.sent[0] as { saw: Record<string, string> }).saw[`homework:${due}`]).not.toBe("");
  await until(() => c.desk.outbox.count === 0 && c.p().rest.some((r) => r.key === due)); expect(c.key("not-here")).toBeDefined();
  expect(c.desk.unsettled()).toEqual([]); c.desk.close();
});

test("Q16 'Not here' that waits on the device is there again when the page dies before a line comes", async () => {
  const device = madeUpDevice(), b = await open({ device }); b.page.setLine({ away: true }); b.tap("not-here"); b.tap("absent:ill"); await until(() => !b.desk.outbox.line); b.desk.close();
  const page = b.page; page.setLine({ away: false }); page.setLine({ slow: 60 });
  const c = await open({ device, page }); expect(c.says()).toContain("Not here Ill"); expect(c.says()).toContain("Not sent yet");
  await until(() => c.desk.outbox.count === 0); expect(c.says()).toContain("Not here Ill"); c.desk.close();
});

test("Q16 without a line it is kept on the device and says so; refused it does not stand there", async () => {
  const device = madeUpDevice(), b = await open({ device }); b.page.setLine({ away: true });
  b.tap("not-here"); b.tap("absent:ill"); await until(() => !b.desk.outbox.line);
  expect(b.says()).toContain("Not sent yet"); expect(((await device.taps.all()) as { taps: unknown[] }).taps.length).toBe(1);
  b.page.setLine({ away: false }); await until(() => b.desk.outbox.count === 0); expect(b.says()).not.toContain("Not sent yet"); b.desk.close();
  const c = await open(); c.page.answer = (p) => ({ is: "refused", tap: p.tap, code: "judged_already" });
  c.tap("not-here"); c.tap("absent:ill"); await until(() => c.desk.unsettled().length === 1);
  expect(c.key("not-here")).toBeDefined(); c.desk.close();
});

test("Q16 a late row from Not here arriving after Here is kept does not show Not here again", async () => {
  const b = await open();
  const day = b.desk.board!.day;
  const recKey = `${VEGA.key}|${day}`;
  let lateRow: (() => void) | null = null;
  b.page.press = async (p) => {
    if (p.do === "not_here" && !p.here) {
      lateRow = () => b.desk.hear({
        is: "rows", seq: 1,
        put: [{ part: "record", student: VEGA.key, key: recKey, revision: "rev-1", about: "", label: day, state: "draft", kind: "N", day, n: 1, text: p.reason ?? "said_today", early: 0, copied: 0, was: "" }],
        gone: [],
      }, 1);
      return { is: "kept", tap: p.tap, again: false, seq: 1, revisions: { [`lesson_record:${recKey}`]: "rev-1" } };
    }
    if (p.do === "not_here" && p.here) {
      return { is: "kept", tap: p.tap, again: false, seq: 2, revisions: { [`lesson_record:${recKey}`]: "rev-2" } };
    }
    return b.page.answer(p);
  };
  b.tap("not-here"); b.tap("absent:said_today");
  await until(() => b.desk.outbox.count === 0);
  expect(b.says()).toContain("Not here Said today");
  b.tap("here");
  await until(() => b.desk.outbox.count === 0);
  expect(b.desk.absenceOf(VEGA.key)).toBeNull();
  // Now the row from the FIRST press arrives late (seq 1, rev-1, kind "N").
  lateRow!();
  expect(b.desk.absenceOf(VEGA.key)).toBeNull();
  expect(b.says()).not.toContain("Not here Said today");
  expect(b.key("not-here")).toBeDefined();
  b.desk.close();
});

test("Q84 one line, a day that begins at the next lesson, and for whom: the key keeps it, and it lies there until 'Done'", async () => {
  const b = await open(); b.tap("remind");
  expect(b.key("remind:follow_up")!.props["aria-disabled"]).toBe("true"); // nothing written yet
  b.drawn().find((n) => n.props["data-field"] === "remind")!.props.input!("Bring the compass");
  const due = b.desk.slipOf(b.p()).due; expect(due).toBe(nextLesson(b.desk, b.p()));
  b.tap("remind:later"); const later = b.desk.slipOf(b.p()).due; expect(later > due).toBe(true); b.tap("remind:earlier"); expect(b.desk.slipOf(b.p()).due).toBe(due);
  b.page.setLine({ slow: 0 });
  b.tap("remind:follow_up"); await until(() => b.sent.length === 1);
  expect(b.sent[0]).toMatchObject({ do: "remind", student: VEGA.key, text: "Bring the compass", kind: "follow_up", due });
  await until(() => b.desk.outbox.count === 0 && b.p().rest.some((r) => r.part === "reminder"));
  const row = b.p().rest.find((r) => r.part === "reminder")!;
  expect(b.says()).toContain("Bring the compass"); b.page.setLine({ slow: 60 }); b.tap(`reminded:${row.key}`);
  // Until the store has kept it, it lies there and says so; it cannot be pressed twice.
  expect([b.says().includes("Bring the compass"), b.says().includes("Not sent yet"), b.key(`reminded:${row.key}`)]).toEqual([true, true, undefined]);
  await until(() => b.sent.length === 2); expect(b.sent[1]).toMatchObject({ do: "reminded", reminder: row.key });
  await until(() => !b.says().includes("Bring the compass")); b.desk.close();
});

test("Q84 what is for the parent has no 'Done': it goes with the next record; a closed day is no day to be reminded on", async () => {
  const b = await open(); b.tap("remind"); b.drawn().find((n) => n.props["data-field"] === "remind")!.props.input!("New book next week"); b.tap("remind:parent_notice");
  await until(() => b.sent.length === 1 && b.p().rest.some((r) => r.part === "reminder"));
  const row = b.p().rest.find((r) => r.part === "reminder")!; expect([b.sent[0]!.do === "remind" && b.sent[0].kind, b.key(`reminded:${row.key}`), b.says().includes("For the parent")]).toEqual(["parent_notice", undefined, true]);
  b.page.jobs.beside.days = [{ key: "c-1", revision: "1", day: "2027-01-18", kind: "closed", label: "Closed", student: "" }]; b.page.jobs.tellBeside(); await until(() => (b.desk.board?.days.length ?? 0) === 1);
  expect([openDay(b.desk, b.p(), "2027-01-18", 1), openDay(b.desk, b.p(), "2027-01-18", -1)]).toEqual(["2027-01-19", "2027-01-17"]); b.desk.close();
});

test("Q86 opening a pupil asks for his results once, 'Read today' asks again, and the page says as of when, with the reason when it cannot", async () => {
  const b = await open(), page = () => text(all(pupilPage(b.desk, b.p(), layoutOf({ width: 1280, height: 800, fold: "flat" }, { text_px: 18, parts_scale: 1, pupils: 3 }), "#cccccc"))[0]).replace(/\s+/g, " ");
  // Nobody has tried yet: that it "could not be read" was never true here (R94).
  expect(page()).toContain("Results not read yet");
  b.desk.goPupil(VEGA.key); await until(() => b.page.reads.length === 1); expect(b.page.reads).toEqual([VEGA.key]);
  await until(() => b.desk.resultsOf(VEGA.key) !== null); expect(page()).toContain("Results as of");
  await b.desk.read(VEGA.key); expect(b.page.reads.length).toBe(2);
  b.page.jobs.beside.results = [{ student: VEGA.key, at: "2027-01-11T08:00:00Z", code: "read_failed" }]; b.page.jobs.tellBeside(); await until(() => b.desk.resultsOf(VEGA.key)?.code === "read_failed");
  expect(page()).toContain(b.desk.word("read_failed")); expect(b.sent).toEqual([]); b.desk.close();
});

test("Q86 a test that is marked otherwise on the LMS is named with its numbers, and the marks here stay", async () => {
  const b = await open(), page = () => text(all(pupilPage(b.desk, b.p(), layoutOf({ width: 1280, height: 800, fold: "flat" }, { text_px: 18, parts_scale: 1, pupils: 3 }), "#cccccc"))[0]).replace(/\s+/g, " ");
  expect(page()).not.toContain("Marked otherwise on the LMS");
  b.page.jobs.beside.results = [{ student: VEGA.key, at: "2027-01-11T08:00:00Z", differs: [{ sitting: "lms:930000000001", label: "Prime factors 1-1", numbers: [2, 5] }] }]; b.page.jobs.tellBeside(); await until(() => b.desk.resultsOf(VEGA.key) !== null);
  expect(page()).toContain("Marked otherwise on the LMS Prime factors 1-1: 2, 5"); b.desk.close();
});

test("Q12 what he leaves out, and what he takes back, says so until the store has kept it", async () => {
  const b = await open(), page = () => text(all(pupilPage(b.desk, b.p(), layoutOf({ width: 1280, height: 800, fold: "flat" }, { text_px: 18, parts_scale: 1, pupils: 3 }), "#cccccc"))[0]).replace(/\s+/g, " ");
  b.page.setLine({ slow: 60 }); b.desk.leave("report", `${VEGA.key}|2027-01-11`, VEGA.key, true); expect(page()).toMatch(/Left out .*Not sent yet/);
  await until(() => b.desk.outbox.count === 0 && (b.desk.board?.left_out.length ?? 0) === 1); expect(page()).not.toContain("Not sent yet"); expect(b.desk.leftOf(VEGA.key)).toMatchObject([{ sent: true }]);
  b.desk.leave("report", `${VEGA.key}|2027-01-11`, VEGA.key, false); expect(b.desk.leftOf(VEGA.key)).toMatchObject([{ sent: false, back: true }]);
  await until(() => b.desk.outbox.count === 0 && b.desk.leftOf(VEGA.key).length === 0); b.desk.close();
});
