import { expect, test } from "bun:test";
import { madeUpDevice } from "../../../contract/device/made-up.ts";
import { PUPILS, TODAY } from "../../../contract/invented/class.ts";
import type { Press } from "../../../contract/messages/press.ts";
import { hideProposalForRule, hidingSeed } from "../../../contract/rules.ts";
import { REASON_CODES } from "../../../contract/vocabulary.ts";
import { WHY_MS } from "../../desk.ts";
import { layoutOf } from "../../layout.ts";
import { findHeld } from "../../model.ts";
import { deck } from "../../views/deck.ts";
import { told } from "../../views/plate.ts";
import { all, bench, text, until, wait } from "./open.ts";
import { quickPauses } from "../quick.ts";

quickPauses();

const VEGA = PUPILS.vega.key, STEP = `section_state:${VEGA}|ZZ01|11|2`, RULE = "done_all_solved@1";
const LAYOUT = layoutOf({ width: 1280, height: 800, fold: "flat" }, { text_px: 18, parts_scale: 1, pupils: 3 });
/** The board with one section of which every wrong item was solved again, and what the rule says to it. */
async function open(o: { hidden?: boolean; propose?: boolean; device?: ReturnType<typeof madeUpDevice> } = {}) {
  const b = await bench(o.device ? { device: o.device } : {}), section = b.desk.pupils().flatMap((p) => p.units.flatMap((u) => u.sections)).find((s) => s.known && s.open && !s.early && s.items.length > 0 && s.before.length === 0 && s.items.every((i) => i.state !== "ungraded"))!, { object } = section;
  for (const i of section.items) { b.desk.take(i.object); b.desk.press(b.desk.keys().find((k) => k.word === "done")!); }
  await until(() => b.desk.outbox.count === 0 && b.sent.length === section.items.length, "every wrong item is solved"); b.sent.length = 0;
  if (o.propose !== false) { b.page.jobs.beside.proposals = [{ object, rule: RULE, value: { verdict: "done" }, reason: "Each wrong item was solved again", hidden: o.hidden ?? false }]; b.page.jobs.tellBeside(); await until(() => (b.desk.board?.proposals.length ?? 0) === 1, "the proposal is there"); }
  const drawn = () => all(deck(b.desk, LAYOUT)), key = (id: string) => drawn().find((n) => n.props["data-press"] === id), says = () => text(drawn()[0]).replace(/\s+/g, " ");
  const tap = (id: string): void => { const k = key(id); if (!k || k.props["aria-disabled"]) throw new Error(`no key ${id}`); k.props.press!(); };
  const verdict = (word: string): void => tap(drawn().find((n) => String(n.props.class).split(" ").includes(`v-${word}`))!.props["data-press"] as string);
  const lit = () => drawn().filter((n) => /\blit\b/.test(String(n.props.class))).map((n) => String(n.props.class).match(/v-(\w+)/)![1]);
  return { ...b, object, key, says, tap, verdict, lit, state: () => findHeld(b.desk.pupils(), object)?.held.state };
}
const decided = (p: Press | undefined): Record<string, unknown> => (p && "decided" in p ? p.decided : {}) as Record<string, unknown>;

test("Q5 only done is lit, on a section and with its reason in one line; the press names rule, version and what was proposed", async () => {
  const b = await open(); b.desk.take(b.object);
  expect([b.lit(), b.says().includes("By rule: Done . Each wrong item was solved again")]).toEqual([["done"], true]);
  // Not by colour alone: the key says it too.
  expect(text(b.key("verdict:0"))).toContain("Proposed");
  b.verdict("done"); await until(() => b.sent.length === 1);
  expect(decided(b.sent[0])).toMatchObject({ proposal_by: "code", proposal: "Each wrong item was solved again", proposal_version: RULE, rule: RULE, proposed: { verdict: "done" }, blind: false, on_paper_first: false });
  expect(b.desk.why).toBeNull();
  // Everything else on the board has no proposal, and an item never.
  for (const p of b.desk.pupils()) for (const u of p.units) for (const s of u.sections) for (const x of [s, ...s.items]) { if (x.object === b.object) continue; b.desk.take(x.object); expect([x.object, b.lit()]).toEqual([x.object, []]); }
  b.desk.close();
  const c = await open({ propose: false }); c.desk.take(c.object); c.verdict("done"); await until(() => c.sent.length === 1);
  expect(decided(c.sent[0])).toMatchObject({ proposal_by: "nobody", blind: false }); expect(decided(c.sent[0])).not.toHaveProperty("rule");
  c.desk.close();
});

test("Q5 a stopped rule proposes nothing", async () => {
  const b = await open();
  b.page.jobs.beside.rules_stopped = [{ rule: "done_all_solved", revision: "1", version: "1", fault: "wrong_done", at: "2027-01-10T08:00:00Z" }]; b.page.jobs.tellBeside(); await until(() => b.desk.stopped.length === 1);
  b.desk.take(b.object);
  expect([b.lit(), b.desk.offer()]).toEqual([[], null]);
  b.desk.close();
});

test("Q6 against the proposal he may say why with one of ten keys; the press waits on the device for it and never for ever", async () => {
  const b = await open(); b.desk.take(b.object); b.verdict("open" === b.state() ? "assumed" : "open");
  // Seen at once and counted, but not sent.
  expect([b.state(), b.desk.outbox.count, b.sent.length]).toEqual(["assumed", 1, 0]);
  expect(REASON_CODES.map((c) => b.key(`why:${c}`) !== undefined)).toEqual(REASON_CODES.map(() => true));
  b.tap("why:retest_ahead"); await until(() => b.sent.length === 1);
  expect(decided(b.sent[0])).toMatchObject({ reason_code: "retest_ahead", rule: RULE, proposed: { verdict: "done" } });
  await until(() => b.desk.outbox.count === 0); b.desk.close();
  // Not pressing one blocks nothing: the next thing he does sends it.
  const c = await open(); c.desk.take(c.object); c.verdict("assumed"); await wait(20); expect(c.sent.length).toBe(0);
  c.desk.goPupil(VEGA); await until(() => c.sent.length === 1);
  expect(decided(c.sent[0])).not.toHaveProperty("reason_code"); c.desk.close();
});

test("Q6 a page that dies while it asks has lost nothing", async () => {
  const device = madeUpDevice(), b = await open({ device }); b.desk.take(b.object); b.verdict("assumed"); await wait(10);
  expect(((await device.taps.all()) as { taps: unknown[] }).taps.length).toBe(1);
  b.desk.close();
  const c = await bench({ device, page: b.page }); await until(() => c.sent.length === 1);
  expect(c.sent[0]).toMatchObject({ do: "judge_section", verdict: "assumed" }); c.desk.close();
});

test("Q6 another device was first: what was proposed and his reason stay with the press that he makes his own", async () => {
  const b = await open(); b.desk.take(b.object); b.page.judgeElsewhere(b.object, "waived"); b.page.setLine({ away: true }); b.desk.outbox.lost();
  if (b.state() !== "open") { b.desk.close(); throw new Error("the page has heard of it already"); }
  b.verdict("assumed"); b.tap("why:no_time"); b.page.setLine({ away: false }); await until(() => b.desk.asking().length === 1);
  b.desk.settle(b.object, "take_mine"); await until(() => b.sent.length === 2 && b.desk.outbox.count === 0);
  expect(decided(b.sent[1])).toMatchObject({ correction: "new_fact", reason_code: "no_time", rule: RULE, proposed: { verdict: "done" } }); b.desk.close();
});

test("Q6 unanswered it goes out after five seconds, and until then the plate says that it is not kept", async () => {
  expect(WHY_MS).toBe(5_000);
  const b = await open(); b.desk.take(b.object); b.verdict("assumed");
  expect(b.desk.owns.get(b.object)?.how).toBe("waiting");
  await until(() => b.sent.length === 1, "it goes by itself", 8_000);
  expect(decided(b.sent[0])).not.toHaveProperty("reason_code"); await until(() => b.desk.owns.get(b.object)?.how !== "waiting"); b.desk.close();
}, 15_000);

test("Q6 'No reasons today' stops the question until the next day, on every page of his", async () => {
  const b = await open(); b.desk.take(b.object); b.verdict("assumed"); b.tap("no-reasons"); await until(() => b.sent.length === 1);
  expect(b.desk.noReasons).toBe(true);
  const c = await bench({ page: b.page }); expect([c.desk.noReasons, c.desk.settings.no_reasons_on]).toEqual([true, b.desk.board!.day]);
  c.desk.reasons(true); expect(c.desk.noReasons).toBe(false); c.desk.close();
  b.desk.board!.day = "2027-01-12"; expect(b.desk.noReasons).toBe(false);
  b.desk.close();
});

test("Q7 a finished word that he changes stays readable and asks which of three it was; from open or assumed nothing is asked", async () => {
  const b = await open({ propose: false }); b.desk.take(b.object); b.verdict("assumed"); await until(() => b.sent.length === 1 && b.desk.outbox.count === 0);
  b.desk.take(b.object); b.verdict("waived"); await until(() => b.sent.length === 2 && b.desk.outbox.count === 0);
  expect(decided(b.sent[1])).toMatchObject({ correction: "new_fact" }); expect(b.desk.why).toBeNull();
  for (const [word, why] of [["done", "typo"], ["checked_on_paper", "new_fact"], ["waived", "changed_mind"]] as const) {
    const n = b.sent.length, was = b.state()!;
    b.desk.take(b.object); b.verdict(word);
    expect([b.sent.length, b.key("why:typo") !== undefined, b.key("why:new_fact") !== undefined, b.key("why:changed_mind") !== undefined]).toEqual([n, true, true, true]);
    const old = () => told(b.desk, findHeld(b.desk.pupils(), b.object)!.held).includes(`was ${b.desk.word(was)}`);
    expect(old()).toBe(true);
    b.tap(`why:${why}`); await until(() => b.sent.length === n + 1 && b.desk.outbox.count === 0);
    // Also when the service's own row has come in place of his press.
    await until(() => b.desk.owns.get(b.object) === undefined); expect(old()).toBe(true);
    // And on a page that is opened later.
    const c = await bench({ page: b.page }); expect(told(c.desk, findHeld(c.desk.pupils(), b.object)!.held)).toContain(`was ${c.desk.word(was)}`); c.desk.close();
    expect(decided(b.sent.at(-1))).toMatchObject({ correction: why, supersedes: `d-${b.sent[n - 1]!.tap}` });
  }
  expect(b.desk.asking()).toEqual([]);
  // Unanswered it is a change of mind, which is learnt from; a slip he takes back asks nothing.
  b.desk.take(b.object); b.verdict("done"); b.desk.drop(); b.desk.goPupil(VEGA); await until(() => b.desk.outbox.count === 0);
  expect(decided(b.sent.at(-1))).toMatchObject({ correction: "changed_mind" });
  b.desk.takeBack(); await until(() => b.desk.outbox.count === 0); expect(decided(b.sent.at(-1))).toMatchObject({ correction: "typo" }); expect(b.desk.why).toBeNull();
  b.desk.close();
});

test("Q89 a hidden proposal lights nothing and says that there is one; after his press it is shown, and the press says blind", async () => {
  const b = await open({ hidden: true }); b.desk.take(b.object);
  expect([b.lit(), b.says().includes("Choose first, my proposal comes after"), b.says().includes("solved again")]).toEqual([[], true, false]);
  b.verdict("done"); await until(() => b.sent.length === 1);
  expect(decided(b.sent[0])).toMatchObject({ blind: true, rule: RULE, proposed: { verdict: "done" }, on_paper_first: false });
  expect(b.says()).toContain("The rule said: Done.");
  b.desk.close();
});

test("Q89 what he judged on paper is pressed 'On paper first' and never hidden", async () => {
  const b = await open({ hidden: true }); b.desk.take(b.object); b.tap("paper-first");
  expect(b.lit()).toEqual(["done"]);
  b.verdict("done"); await until(() => b.sent.length === 1);
  expect(decided(b.sent[0])).toMatchObject({ blind: false, on_paper_first: true });
  // It was said of that plate only.
  expect(b.desk.paperFirst).toBe(""); b.desk.close();
});

test("Q89 which homework is hidden is drawn from rule, pupil and day: two devices and a page loaded again draw the same, about one in four; a done never, all done always", () => {
  const seeds = Array.from({ length: 400 }, (_, i) => hidingSeed("homework_amount@2", { pupil: `p-${i}`, day: TODAY })), draw = (rule = "homework_amount@2") => seeds.map((s) => hideProposalForRule(rule, s));
  expect(draw(RULE).some(Boolean)).toBe(false);
  expect(draw("all_done_a@1").every(Boolean)).toBe(true);
  expect(draw()).toEqual(draw());
  const n = draw().filter(Boolean).length; expect(n > 70 && n < 130).toBe(true);
});
