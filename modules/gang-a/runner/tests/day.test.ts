/**
 * The whole invented day with the runner at work beside it: the teacher's presses at their times, what goes wrong outside at the times of
 * the day, and nothing that the test does in the runner's place. Drafts are made anew from the false world, because the texts, rows and
 * files behind the presses of day.ts are only written down there.
 */
import { afterAll, expect, setDefaultTimeout, test } from "bun:test";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { baseDigest } from "../../contract/effect/approval.ts";
import { DAY, DAY_END, timeAt, type DayStep } from "../../contract/invented/day.ts";
import { NEXT_LESSON, PUPILS, TODAY } from "../../contract/invented/class.ts";
import { complete, draftOf, NOTHING_READ } from "../../contract/invented/play.ts";
import { sweep } from "../../contract/job/scratch.ts";
import { effectKey } from "../../contract/keys.ts";
import type { Drawn } from "../../contract/messages/context.ts";
import type { Press } from "../../contract/messages/press.ts";
import type { JobKindId } from "../../contract/vocabulary.ts";
import { reportForm } from "../../contract/invented/report.ts";
import { Journal } from "../journal.ts";
import { House } from "./house.ts";
import { of, pdfs, row } from "./presses.ts";

// The disk is written for each line of a journal, and a checking host may be slow.
setDefaultTimeout(120_000);
afterAll(sweep);
type His = Extract<DayStep, { by: "teacher" }>;
const min = (m: number): number => Date.parse(timeAt(0)) + m * 60_000;
const nameOf = (key: string) => (Object.keys(PUPILS) as (keyof typeof PUPILS)[]).find((n) => PUPILS[n].key === key)!;

test("D1 the invented day runs through the runner and the false edu-ops to its end", async () => {
  const h = new House(false, false), whole = pdfs(h.rig, 10), rest = pdfs(h.rig, 4), kept = () => { h.start(); };
  h.rig.now = min(0);
  // Both files begin before the day does.
  rmSync(join(h.state, "journal")); Journal.first(join(h.state, "journal"), () => min(-1));
  h.start();

  /** What he sees and presses, made from the world as it is now. */
  const draw = async (p: Readonly<Record<string, unknown>> & { tap: string; kind: string; subject: string; day: string; thing: string; recipient: string; content: unknown }): Promise<{ press: Record<string, unknown>; sees: readonly string[]; again: () => unknown }> => {
    const who = p.subject.startsWith("p-") ? of(nameOf(p.subject), p.day) : null;
    const [job, input, edits, more]: [JobKindId, unknown, unknown, object?] = {
      daily_record: ["daily_record", { ...who, first_day: false }, p.subject === PUPILS.mira.key ? { not_told: ["d-tap-mira-2"] } : {}], study_report: ["study_report", { ...who, sittings: [] }, { total: (p["content"] as { total?: string }).total }], alimtalk: ["alimtalk", who, {}],
      cism: ["cism", { teacher: "t-1", week: p.day }, { texts: {} }], clinic: ["clinic", { ...who, paper: p.thing }, { make: p.content }],
      print: ["print", { subject: p.subject, student: p.subject, day: p.day, thing: p.thing, paper: p.thing, ...(p.tap === "tap-print-3" ? { rest_of: effectKey("tap-print-1") } : {}) }, { printer: p.recipient.slice("printer:".length), /** The paper came out by then: he asks for one more set of it. */ ...(p.tap === "tap-print-4" ? { again: effectKey("tap-print-3") } : {}) }, p.tap === "tap-print-3" ? rest : whole],
    }[p.kind as "print"] as never;
    let x = await h.rig.draft(job, input, edits, (more ?? {}) as Record<string, unknown>);
    if (job === "daily_record" && h.rig.fill(x.d, p.tap)) x = await h.rig.draft(job, input, edits);
    return { press: { ...x.press, base: baseDigest(x.d.base) }, sees: x.sees, again: x.again };
  };
  const morning = new Map<string, string>(), after = new Map<string, string>(), revision = (id: string): string => h.store.get(id.slice(0, id.indexOf(":")), id.slice(id.indexOf(":") + 1))?.revision ?? "";
  for (const s of DAY) if (s.by === "teacher") for (const id of s.sees) if (!morning.has(id)) morning.set(id, revision(id));

  const { fromPress, answerTo } = await import("../../contract/store/from-press.ts"), { EFFECT_RULES } = await import("../../contract/effect/rules.ts"), { TEACHER } = await import("../../contract/invented/class.ts");
  const sent = new Map<string, { p: Press; draft: (x: Press) => ReturnType<typeof draftOf> }>();
  const press = async (s: His): Promise<string> => {
    let one = sent.get(s.press.tap);
    if (!one) {
      // A record that is asked about or refused for another reason than its text has the text of the store too, with the code that the draft filled in.
      const planned = s.press as unknown as Parameters<typeof draw>[0], drawn = s.gives.is === "kept" || (planned.kind === "daily_record" && ["slot_taken", "not_allowed_here"].includes(s.gives.code ?? ""));
      const real = drawn && ["approve_text", "request_effect"].includes(s.press.do) ? await draw(planned) : null;
      const step = real ? { ...s, press: { ...(s.press as object), ...real.press, /** He saw all of it. */ pages_shown: (real.again() as Drawn).pages, tap: s.press.tap, device: s.press.device } as His["press"], sees: real.sees } : s;
      one = { p: { ...complete(step, (id) => (typeof s.old === "string" ? after.get(`${s.old} ${id}`) ?? "" : s.old ? morning.get(id) ?? "" : revision(id))), at: timeAt(s.min) }, draft: real ? () => real.again() as Drawn : (x) => draftOf(s, x) };
      sent.set(s.press.tap, one);
    }
    const now = timeAt(s.min), made = fromPress(one.p, { teacher: TEACHER, now, find: (t, k) => h.store.get(t, k), ...NOTHING_READ, was: (t, k, r) => h.store.was(t, k, r), ask: (fn, args) => h.store.fn(fn, args), there: () => s.there ?? null, ruleOf: (k) => EFFECT_RULES[k as "print"], draft: one.draft });
    const a = answerTo(one.p.tap, made.ok ? h.store.batch(made.batch, now) : made, 1);
    kept_(a.is);
    // The service writes its line before the page hears of it.
    if (a.is === "kept" && !a.again) h.rig.presses!.push({ at: now, is: "kept", tap: one.p.tap, do: one.p.do, object: Object.keys(one.p.saw)[0] ?? "", student: "student" in one.p ? one.p.student ?? "" : "", effect: a.effect ?? "" });
    return a.is + ("code" in a ? ` ${a.code}` : "");
  };
  // The files of a print lie with the runner once he has seen them.
  const { copyFileSync } = await import("node:fs");
  function kept_(is: string): void { if (is === "kept") for (const [sha, from] of h.rig.files) if (!h.files.has(sha)) copyFileSync(from, h.files.path(sha)); }

  let dump = -1;
  /** What happens around him, right after the press of this tap. */
  const around: Record<string, () => Promise<void> | void> = {
    "tap-save-vega-1": () => { h.heldUntil = min(26.3); },
    // Somebody types into the row between his press and the call.
    "tap-save-vega-3": () => { h.rig.world.rows[`${PUPILS.vega.lms}|${TODAY}`] = { progress: "Typed by hand" }; },
    "tap-save-mira-1": () => { h.heldUntil = min(29.8); },
    "tap-save-mira-2": async () => { h.rig.mode = "dailyrecord apply=die_before"; await h.live(60, () => h.state_("tap-save-mira-2") === "uncertain"); h.rig.mode = "ok"; },
    "tap-save-deneb": () => { h.heldUntil = min(35.4); }, "tap-save-altair": () => { h.heldUntil = min(47); },
    "tap-print-1": async () => { h.rig.mode = "print apply=unverified"; h.rig.world.printer = { still: 1000 }; await h.live(60, () => h.state_("tap-print-1") === "uncertain"); h.rig.mode = "ok"; },
    // The printer has ended: at its next look the runner asks for the sheets.
    "tap-print-2": () => { h.rig.world.printer = {}; },
    "tap-cism-2": async () => { h.rig.mode = "cism save=unverified_absent"; await h.live(60, () => h.state_("tap-cism-2") === "uncertain"); h.rig.mode = "ok"; h.rig.now = min(106.1); },
    // On the day before his next lesson the pupil is in the class there, too.
    "tap-read-1": () => { h.pace = 30; },
    "tap-talk-4": async () => { await h.live((min(4290) - h.now) / 1000); h.pace = 1; h.rig.world.no_row = []; },
    // These three stand before the clinic and have not had their turn when the store goes. His message is written while the report lies there; in the day it is another press that waits before it.
    "tap-report-altair": () => { h.hides.add("tap-report-altair"); const f = h.rig.world.rows[`${PUPILS.altair.lms}|${TODAY}`]!; h.rig.world.reports[`${PUPILS.altair.lms}|${TODAY}`] = reportForm(PUPILS.altair.lms, f, "B"); },
    "tap-print-4": () => { h.hides.add("tap-print-4"); },
    "tap-msg-altair": () => { h.hides.add("tap-msg-altair"); delete h.rig.world.reports[`${PUPILS.altair.lms}|${TODAY}`]; },
    // The dump is made here. After it two calls go out: one that dies, and one whose press the dump does not know at all.
    "tap-make-rigel": async () => {
      dump = h.kept.length;
      h.rig.world.rows[`${PUPILS.vega.lms}|${NEXT_LESSON}`] = row;
      expect((await h.rig.press("study_report", "invented-lost", { ...of("vega", NEXT_LESSON), sittings: [] }, { total: "A" })).is).toBe("kept");
      h.rig.mode = "clinic save=die_before";
      await h.live(30);
      expect([h.state_("invented-lost"), h.state_("tap-make-rigel")]).toEqual(["confirmed", "uncertain"]);
      h.rig.mode = "ok"; h.hides.clear();
      h.restore(dump);
      kept();
    },
  };
  /** Where the runner of day.ts knows by itself, the recordings say that nobody but he can tell. He looks and says so. */
  const asked: Record<string, () => void> = {
    "tap-save-mira-4": () => {
      expect([h.effect("tap-save-mira-2").askHim, h.word("tap-save-mira-2", false)]).toEqual([true, "kept"]);
      // A real plan has its time in its digest (S/dailyrecord-g3.ts:648); in the false world the same text is the same plan, and used up.
      h.before = (argv) => { if (argv[1] === "draft") h.rig.world.attempts = h.rig.world.attempts.filter((a) => Object.keys(a.told).length === 0); };
    },
    // Nothing of these three had begun, and the journal was whole when he pressed: nobody asks him (contract R15).
    "tap-report-altair-0": () => { expect(["tap-report-altair", "tap-msg-altair", "tap-print-4"].map((t) => [h.effect(t).state, h.effect(t).reason, h.effect(t).askHim])).toEqual(Array.from({ length: 3 }, () => ["refused", "restored", false])); },
  };
  const wrong: string[] = [];
  for (const [i, s] of DAY.entries()) {
    // What the service keeps by itself (contract R47): the test keeps it in its place. The strays and what a restore lost are the runner's own.
    if (s.by === "runner" && "keeps" in s && !["note_stray", "note_restore"].includes(s.keeps.action_type)) {
      if (min(s.min) > h.now) await h.live((min(s.min) - h.now) / 1000);
      const a = h.store.batch({ request_id: `day-keeps-${i}`, actions: [{ ...s.keeps, request_id: "1" }] }, timeAt(s.min));
      if (!a.ok) wrong.push(`${s.keeps.action_type}: ${a.failed[0] ?? a.code}`);
    }
    if (s.by !== "teacher") continue;
    if (min(s.min) > h.now) await h.live((min(s.min) - h.now) / 1000);
    asked[s.press.tap]?.();
    // The runner wrote down this restore itself, under the time at which it found it (R52, R53): that one he looks at.
    const open = h.store.fn("sql_restores", {}) as { key: string }[];
    if (s.press.do === "see_restore") expect(open.length).toBe(1);
    const his = s.press.do === "see_restore" ? { ...s, press: { ...s.press, restore: open[0]!.key }, sees: [] } as His : s;
    const got = await press(his), want = s.gives.is + (s.gives.code ? ` ${s.gives.code}` : "");
    if (got !== want) wrong.push(`${s.press.tap}: ${got}, not ${want}`);
    if (got === want) await around[s.press.tap]?.();
    for (const x of DAY) if (x.by === "teacher" && x.old === s.press.tap) for (const id of x.sees) after.set(`${s.press.tap} ${id}`, revision(id));
  }
  h.pace = 1;
  await h.live(300);
  if (wrong.length) console.log(h.log.join("\n"));
  expect(wrong).toEqual([]);
  expect(Object.fromEntries(Object.keys(DAY_END).map((t) => [t, h.state_(t)]))).toEqual({ ...DAY_END });
  expect(h.store.fn("sql_effects_open", {})).toEqual([]);
  expect(h.store.keys("stray_effect")).toEqual(["journal:e-invented-lost"]);
  // Outside, everything that is confirmed took place once, and nothing else but the half print and the lost report.
  // The week is there by his word alone: the false world says that it is not, and only he can have looked.
  const done = h.rig.world.done.map((d) => d.command), count = (c: string): number => done.filter((x) => x === c).length;
  expect(Object.fromEntries([...new Set(done)].sort().map((c) => [c, count(c)]))).toEqual({ "alimtalk send": 1, "clinic save": 1, "dailyrecord apply": 6, "print apply": 2, "studyreport save": 3 });
  // His word ended these two in the store, but their ledgers cannot hear it yet (contract R38): the week's still lists the field as open
  // with "it happened", and that of clinics cannot be told. So the journal keeps them open and the runner tries again; nothing else.
  expect(h.journal.unsettled.filter((l) => l.effect !== "e-invented-lost").map((l) => [l.effect, l.state])).toEqual([["e-tap-cism-2", "uncertain"], ["e-tap-make-rigel", "uncertain"]]);
  expect(["tap-cism-2", "tap-make-rigel"].map((t) => h.state_(t))).toEqual(["confirmed", "refused"]);
});
