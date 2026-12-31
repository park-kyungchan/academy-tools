/** Killed at each of its steps, for each kind: never a second call, nothing left hanging, and the button back when nothing happened. */
import { afterAll, expect, setDefaultTimeout, test } from "bun:test";
import { readdirSync } from "node:fs";
import { FAKE_MODES } from "../../contract/fake/edu-ops.ts";
import { sweep } from "../../contract/job/scratch.ts";
import { EFFECT_RULES } from "../../contract/effect/rules.ts";
import type { EffectKind } from "../../contract/vocabulary.ts";
import { House } from "./house.ts";
import { DOES, KINDS } from "./presses.ts";

// The disk is written for each line of a journal, and a checking host may be slow.
setDefaultTimeout(120_000);
afterAll(sweep);
const TAP = "tap-crash-1", OVER = ["confirmed", "refused"];

async function house(kind: EffectKind): Promise<House> {
  const h = new House();
  await h.press(kind, TAP);
  return h;
}
/** What must hold however it was killed. Gives where it ended. */
function sound(h: House, kind: EffectKind, where: string): string {
  const e = h.effect(TAP), is = { where, state: e.state, asks: e.askHim, calls: h.ran(DOES[kind]), happened: h.happened };
  expect({ ...is, once: is.calls <= 1 && is.happened <= 1 }).toEqual({ ...is, once: true });
  // Over, or he is asked: nothing waits for something that never comes.
  expect({ ...is, settled: OVER.includes(e.state) || e.askHim }).toEqual({ ...is, settled: true });
  expect({ ...is, true: e.state === "confirmed" ? is.happened === 1 : e.state === "refused" ? is.happened === 0 : true }).toEqual({ ...is, true: true });
  if (OVER.includes(e.state)) expect({ where, left: readdirSync(h.plans) }).toEqual({ where, left: [] });
  expect({ where, newer: h.journal.unsettled.map((l) => l.state) }).toEqual({ where, newer: OVER.includes(e.state) || !h.journal.of(e.id) ? [] : ["uncertain"] });
  return e.state;
}

for (const kind of KINDS) test(`C1 ${kind}: killed at each step, it is called at most once and settled`, async () => {
  const clean = await house(kind);
  clean.start();
  await clean.live(300);
  expect([clean.state_(TAP), clean.happened, readdirSync(clean.plans)]).toEqual(["confirmed", 1, []]);
  const steps = clean.steps, ends: string[] = [];
  expect(steps).toBeGreaterThan(10);
  for (let n = 1; n <= steps; n++) {
    const h = await house(kind);
    expect(await h.killedAt(n, 900)).toBe(true);
    ends.push(sound(h, kind, `${n} ${h.where}`));
    if (OVER.includes(h.state_(TAP))) continue;
    // He looks himself; a print he counts.
    const happened = h.happened === 1, said = EFFECT_RULES[kind].sheets ? h.count(TAP, happened ? h.effect(TAP).sheetsTotal : 0) : h.word(TAP, happened);
    expect(said).toBe("kept");
    await h.live(900);
    sound(h, kind, `${n} ${h.where}, then his word`);
  }
  // Most deaths come before the call or after its answer was written down: those end as if nothing had been.
  expect(ends.filter((e) => e === "confirmed").length).toBeGreaterThan(ends.length / 2);
});

for (const kind of KINDS) test(`C2 ${kind}: whatever the call answers, it is called once and settled`, async () => {
  for (const mode of FAKE_MODES) {
    // Drive is held by nobody: its program knows no such answer.
    if (kind === "drive" && mode === "busy") continue;
    const h = await house(kind);
    h.rig.mode = `${DOES[kind]}=${mode}`;
    h.start();
    await h.live(mode === "busy" ? 20 : 900);
    if (mode === "busy") { expect([h.state_(TAP), h.happened]).toEqual(["queued", 0]); h.rig.mode = "ok"; await h.live(60); expect([h.state_(TAP), h.happened]).toEqual(["confirmed", 1]); continue; }
    // A part of it is on the other side: nobody can call that done or undone.
    if (mode === "half") { expect([mode, h.ran(DOES[kind]) <= 1, h.state_(TAP) !== "queued", h.state_(TAP) === "refused" && h.happened > 0]).toEqual([mode, true, true, false]); continue; }
    expect([mode, sound(h, kind, mode)]).toEqual([mode, h.state_(TAP)]);
  }
});
