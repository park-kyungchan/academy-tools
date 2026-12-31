/** Every recorded answer of an operation that carries something out or prepares it, given to the runner as it was recorded. */
import { afterAll, expect, setDefaultTimeout, test } from "bun:test";
import { answer } from "../../contract/fake/edu-ops.ts";
import { sweep } from "../../contract/job/scratch.ts";
import { describeOp, OP_IDS, type OpId } from "../../contract/ops/table.ts";
import { ended, realRecordings, recordings, type Recording } from "../../contract/recordings/read.ts";
import { judge } from "../../contract/ops/table.ts";
import type { EffectKind } from "../../contract/vocabulary.ts";
import { House } from "./house.ts";
import { pressEach } from "./presses.ts";

// The disk is written for each line of a journal, and a checking host may be slow.
setDefaultTimeout(120_000);
afterAll(sweep);
const TAP = "tap-mean-1", all = [...recordings(), ...realRecordings()];
/** The words of the command, and whether it is the dry run or the approved one: that names the operation. */
const shape = (argv: readonly string[]): string => [...argv.slice(0, 2), ...["--approve=", "--dry-run"].filter((f) => argv.some((a) => a.startsWith(f)))].join(" ");

/** Which operations each kind of press comes to, in the order in which it asks them. */
const WAY: readonly { kind: EffectKind; as?: "pool"; act: OpId; prepares: readonly OpId[] }[] = [
  { kind: "daily_record", act: "dailyrecord.apply", prepares: ["dailyrecord.get", "dailyrecord.draft"] }, { kind: "clinic", act: "clinic.save", prepares: ["clinic.plan"] }, { kind: "print", act: "print.apply", prepares: ["print.plan"] },
  { kind: "study_report", act: "studyreport.save", prepares: ["studyreport.plan"] }, { kind: "alimtalk", act: "alimtalk.send", prepares: ["alimtalk.plan"] }, { kind: "exam_paper", act: "exam.save", prepares: ["exam.draft", "exam.save_plan"] },
  { kind: "exam_paper", as: "pool", act: "exam.pool_save", prepares: ["exam.draft", "exam.pool_plan"] }, { kind: "exam_assign", act: "exam.assign", prepares: ["exam.assign_plan"] }, { kind: "cism", act: "cism.save", prepares: ["cism.get", "cism.plan"] }, { kind: "drive", act: "drive.upload", prepares: [] },
];
async function given(w: (typeof WAY)[number], r: Recording, does: (argv: readonly string[], h: House) => void): Promise<{ h: House; acts: () => number }> {
  const h = new House();
  expect((await pressEach(h.rig, w.kind, TAP, "vega", w.as)).is).toBe("kept");
  let once = false;
  const isAct = (argv: readonly string[]): boolean => shape(argv) === shape(all.find((x) => x.op === w.act)!.argv);
  h.instead = (argv) => { if (once || shape(argv) !== shape(r.argv)) return null; once = true; does(argv, h); return ended(r); };
  h.start();
  await h.live(1500);
  expect({ op: r.op, about: r.about, once }).toEqual({ op: r.op, about: r.about, once: true });
  return { h, acts: () => h.asked.filter((a) => isAct(a.argv)).length };
}

test("M1 every operation that has an effect is tried here", () => {
  // No job puts a file for the class on Drive yet: `kinds/print.ts` gets it with G26 of jobs.md.
  expect([...WAY.map((w) => w.act), "drive.upload_class"].sort()).toEqual(OP_IDS.filter((id) => describeOp(id).class === "effect").sort());
});

for (const w of WAY) test(`M2 ${w.act}: each recorded answer ends as it meant`, async () => {
  const seen = new Set<string>();
  for (const r of all.filter((x) => x.op === w.act)) {
    seen.add(r.meaning);
    const part = /two fields|first of/.test(r.about) && r.happened > 0, may = ["uncertain", "killed_before", "killed_after"].includes(judge(r.op, ended(r)).is) || r.exit === null;
    const { h, acts } = await given(w, r, (argv, house) => {
      // The world outside becomes what it was when this answer was recorded.
      if (r.meaning === "ok" || may) answer(argv, house.rig.world, () => (r.meaning === "ok" ? "ok" : part ? "half" : r.happened > 0 ? "die" : "die_before"));
    });
    const e = h.effect(TAP), is = { about: r.about, meaning: r.meaning, state: e.state, asks: e.askHim, calls: acts() };
    if (r.meaning === "ok") expect(is).toEqual({ ...is, state: "confirmed", calls: 1 });
    else if (r.meaning === "busy") expect({ ...is, done: h.happened }).toEqual({ ...is, state: "confirmed", calls: 2, done: 1 });
    else if (!may) expect({ ...is, done: h.happened }).toEqual({ ...is, state: "refused", calls: 1, done: 0 });
    else {
      // It may have happened: never a second call, and never the wrong word about it.
      expect({ ...is, settled: e.state === "confirmed" || e.state === "refused" || e.askHim }).toEqual({ ...is, calls: 1, settled: true });
      if (e.state === "refused") expect({ ...is, happened: r.happened }).toEqual({ ...is, happened: 0 });
      if (e.state === "confirmed") expect({ ...is, happened: r.happened > 0 && !part }).toEqual({ ...is, happened: true });
    }
  }
  expect(seen.has("ok")).toBe(true);
});

for (const w of WAY) test(`M3 what ${w.act} prepares with: a held account or no answer keeps the press, a no gives it back`, async () => {
  for (const r of all.filter((x) => w.prepares.includes(x.op) && !["ok", "found", "not_found"].includes(x.meaning))) {
    const o = judge(r.op, ended(r)), later = o.is === "busy" || (o.is === "refused" && o.away === true);
    const { h, acts } = await given(w, r, () => {});
    const e = h.effect(TAP), is = { op: r.op, about: r.about, state: e.state, calls: acts() };
    // Somebody's record without a row waits; its own test is L9.
    if (e.state === "waiting") continue;
    expect({ ...is, done: h.happened }).toEqual({ ...is, state: later ? "confirmed" : "refused", calls: later ? 1 : 0, done: later ? 1 : 0 });
  }
});

test("M4 a look that finds the account held or the LMS silent says nothing, whichever command it is", async () => {
  const looks: [EffectKind, OpId][] = [["daily_record", "dailyrecord.reconcile"], ["study_report", "studyreport.reconcile"], ["alimtalk", "alimtalk.reconcile"]];
  for (const [kind, op] of looks) for (const r of all.filter((x) => x.op === op && ["busy", "refused"].includes(x.meaning) && judge(op, ended(x)).is !== "ok" && x.exit === 3 && x.answer?.["reasonCode"] !== "study_report_not_created")) {
    const h = new House();
    await h.press(kind, TAP);
    h.rig.mode = `${{ daily_record: "dailyrecord apply", study_report: "studyreport save", alimtalk: "alimtalk send" }[kind as "alimtalk"]}=die`;
    let looked = 0;
    h.instead = (argv) => (h.state_(TAP) === "uncertain" && shape(argv) === shape(r.argv) && looked++ === 0 ? ended(r) : null);
    h.start(); await h.live(300);
    expect([kind, r.about, looked > 1, h.state_(TAP), h.happened]).toEqual([kind, r.about, true, "confirmed", 1]);
  }
});
