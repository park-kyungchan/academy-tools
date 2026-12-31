/** Browser proof states and press counts for week_list (R50 to R52). A check that fails throws, and counts as wrong. */
export const kind = "week_list";
export const subject = "class:week";
export const input = { day: "2027-01-11" };
// No external effect: like sky_sheet and homework_check, the driver walks our own states and counts.
export const main = null;

const need = (yes, what) => { if (!yes) throw new Error(what); };
const ready = (t) => t.p.waitForFunction(() => gangA.page.desk.sheet?.job?.ready);
/** The plate lies still and its keys take a press. */
const still = async (t) => { await t.p.waitForFunction(() => !document.querySelector(".wl-key.is-coming")); await t.p.waitForTimeout(40); };
const now = (t) => t.p.evaluate(() => document.querySelector(".wl-plate")?.dataset.decision ?? "");
/** Brings one up that does not lie there yet. */
const bring = async (t, key) => { if (await now(t) !== key) await t.press("take:" + key); };
const say = async (t, word) => { const key = await now(t); await t.press(`outcome:${key}:${word}`); return key; };
const said = (t) => t.p.evaluate(() => [...gangA.page.desk.said.values()].filter((s) => s.press.do === "record_outcome").map((s) => [s.press.decision, s.press.verdict, s.press.cause ?? "", s.how]));
/** In the store: what still rests its six seconds on the device goes now. */
const kept = (t, n = 1) => t.p.waitForFunction((n) => (gangA.page.desk.flushMoments(), true) && [...gangA.page.desk.said.values()].filter((s) => s.how === "kept").length >= n && gangA.page.desk.outbox.count === 0, n);
const boxes = (t, of) => t.p.evaluate((of) => JSON.stringify([...document.querySelectorAll(of)].map((e) => { const b = e.getBoundingClientRect(); return [Math.round(b.x), Math.round(b.y), Math.round(b.width), Math.round(b.height)]; })), of);
const openOn = async (t, day) => { await t.p.evaluate((day) => gangA.page.desk.openJob("week_list", "class:week-" + day, { day }), day); await ready(t); await still(t); t.presses = 0; };
/** A Monday after a full week: forty decisions of five pupils. */
const forty = async (t) => {
  await t.p.evaluate(() => {
    const s = gangA.service, job = s.job.bind(s);
    s.job = async (kind, ask) => {
      const a = await job(kind, ask);
      if (kind !== "week_list" || !Array.isArray(a.answer?.content?.due)) return a;
      const kept = new Set([...gangA.page.desk.said.values()].filter((x) => x.how === "kept").map((x) => x.press.decision)), one = a.answer.content.due.filter((d) => d.student);
      a.answer.content.due = Array.from({ length: 40 }, (_, i) => ({ ...one[i % one.length], key: `d-many-${i}` })).filter((d) => !kept.has(d.key));
      return a;
    };
  });
  await openOn(t, "2027-01-18");
};

export const states = [
  { name: "due-list", go: still },
  { name: "too-few", go: async (t) => { await t.press("take:d-invented-done-few"); } },
  { name: "nobody-measured", go: async (t) => { await t.press("take:d-invented-hw-exc"); } },
  { name: "exam", go: async (t) => { await t.press("take:d-invented-exam-1"); } },
  { name: "unknown-causes", go: async (t) => { await t.press("take:d-invented-done-few"); await t.press("outcome:d-invented-done-few:unknown"); } },
  { name: "that-screen", go: async (t) => { await bring(t, "d-invented-done-2"); await t.press("inspect:d-invented-done-2"); await ready(t); await t.p.waitForSelector(".wl-plate.is-back"); } },
  { name: "nothing-kept", go: async (t) => { await t.press("take:d-invented-hw-exc"); await t.press("inspect:d-invented-hw-exc"); await ready(t); await t.p.waitForSelector(".wl-plate.is-back"); } },
  { name: "in-his-hand", go: async (t) => { await still(t); await say(t, "not_held"); await still(t); } },
  { name: "rule-stopped", go: async (t) => { await t.press("take:d-invented-done-1"); await t.press("outcome:d-invented-done-1:not_held"); await kept(t); await ready(t); await still(t); } },
  { name: "corrected-why", go: async (t) => { await t.press("take:d-invented-done-1"); await t.press("outcome:d-invented-done-1:not_held"); await kept(t); await ready(t); await still(t); await t.press("take:d-invented-done-1"); await t.press("outcome:d-invented-done-1:held"); await t.p.waitForSelector(".slip.bears"); } },
  { name: "opens-again-why", go: async (t) => { await still(t); await t.press("take:d-invented-done-1"); await t.press("outcome:d-invented-done-1:not_held"); await still(t); await t.press("reopen:d-invented-done-1"); await t.p.waitForSelector(".slip.bears"); need(/Prime factors · Step 1/.test(await t.p.locator(".slip.bears").innerText()), "the slip names another section"); } },
  { name: "homework-half", go: async (t) => { await still(t); await t.press("take:d-invented-hw-altair"); need(await t.p.locator(".wl-plate .is-counted").count() === 1, "no notches"); } },
  { name: "last-three", go: async (t) => { for (const v of ["held", "not_held", "held", "not_held"]) { await still(t); await say(t, v); } await still(t); const s = await t.p.evaluate(() => { const p = document.querySelector(".wl-plate").getBoundingClientRect(), r = [...document.querySelectorAll(".is-recent li")].map((e) => e.getBoundingClientRect()); return [r.length, r[0].top - p.bottom < 90]; }); need(String(s) === "3,true", String(s)); } },
  { name: "forty-on-monday", go: forty },
  { name: "tuesday", go: (t) => openOn(t, "2027-01-12") },
  { name: "all-judged", go: async (t) => { for (let i = 0; i < 9 && await now(t); i++) { await still(t); await say(t, "not_held"); } await kept(t, 8); await ready(t); } },
];

export const count = [
  {
    name: "five decisions, one press each, nothing moves in the foot", most: 5,
    go: async (t) => {
      await still(t); const foot = await boxes(t, ".wl-words, .wl-last, .foot"), seen = [];
      for (let i = 0; i < 5; i++) { await still(t); seen.push(await say(t, i % 2 ? "held" : "not_held")); need(await boxes(t, ".wl-words, .wl-last, .foot") === foot, "the foot moved"); }
      await kept(t, 5); const got = (await said(t)).map((x) => x[0]);
      need(new Set(seen).size === 5 && JSON.stringify(got) === JSON.stringify(seen), `kept ${JSON.stringify(got)}, not ${JSON.stringify(seen)}`);
    },
  },
  { name: "one unknown with its cause", most: 2, go: async (t) => { await t.press("take:d-invented-done-few"); t.presses = 0; await t.press("outcome:d-invented-done-few:unknown"); await t.press("cause:d-invented-done-few:not_comparable"); await kept(t); } },
  {
    name: "a double tap judges one, never the next pupil", most: 1,
    go: async (t) => {
      await still(t); const first = await say(t, "held");
      const ink = () => t.p.evaluate(() => getComputedStyle(document.querySelector(".wl-key.of-not_held .face")).backgroundColor), resting = await ink();
      for (const ms of [60, 180, 300]) { await t.p.waitForTimeout(ms); await t.p.evaluate(() => document.querySelector(".wl-key.of-held").click()); }
      await still(t); await t.p.waitForTimeout(120); need(await ink() !== resting, "a key that rests looks like one that works");
      const all = await said(t); need(all.length === 1 && all[0][0] === first, `judged ${JSON.stringify(all)}`);
    },
  },
  {
    name: "a word every 0.7 seconds, six of them, and none is lost", most: 0,
    go: async (t) => {
      await still(t); const asked = [];
      for (let i = 0; i < 6; i++) { const from = Date.now(); asked.push(await now(t)); const b = await t.p.locator(".wl-key.of-held").boundingBox(); await t.p.mouse.click(b.x + b.width / 2, b.y + b.height / 2); await t.p.waitForTimeout(Math.max(0, 700 - (Date.now() - from))); }
      const got = (await said(t)).map((x) => x[0]); need(JSON.stringify(got) === JSON.stringify(asked), `${asked.length} pressed, ${got.length} taken`);
    },
  },
  {
    name: "two quick taps on take back give back one", most: 3,
    go: async (t) => {
      for (let i = 0; i < 3; i++) { await still(t); await say(t, "held"); } await still(t);
      for (const ms of [0, 160]) { await t.p.waitForTimeout(ms); await t.p.evaluate(() => { const k = [...document.querySelectorAll(".wl-last .wl-foot-key")].at(-1); k?.click(); }); }
      need((await said(t)).length === 2, `${(await said(t)).length} left of three`);
    },
  },
  {
    name: "one press takes it back, the same plate lies there again, nothing went out", most: 2,
    go: async (t) => {
      await still(t); const first = await say(t, "held"); await still(t); need(await now(t) !== first, "the next plate did not come");
      await t.press("undo"); need(await now(t) === first, "another plate came back"); need((await said(t)).length === 0, "something of it went out");
    },
  },
  {
    name: "the plate and its three keys stand in sight without scrolling", most: 0,
    go: async (t) => { await still(t); const s = await t.p.evaluate(() => { const i = document.querySelector(".tool-drawer .inside").getBoundingClientRect(), p = document.querySelector(".wl-plate").getBoundingClientRect(), k = [...document.querySelectorAll(".wl-key")].map((e) => e.getBoundingClientRect()); return [p.top >= i.top - 1 && p.bottom <= i.bottom, k.length, k.every((b) => b.bottom <= document.documentElement.clientHeight && b.height >= 48)]; }); need(JSON.stringify(s) === "[true,3,true]", JSON.stringify(s)); },
  },
  {
    name: "nothing leans to 'held' where nobody measured", most: 3,
    go: async (t) => {
      for (const k of ["d-invented-hw-exc", "d-invented-done-few", "d-invented-exam-1"]) { await t.press("take:" + k); const s = await t.p.evaluate(() => [document.querySelectorAll(".wl-plate > .wl-lane .wl-ball:not(.is-few)").length, document.querySelectorAll(".wl-key.of-held.is-by-numbers").length]); need(s[1] === 0 && (s[0] === 0 || k.includes("exam")), `${k}: ${s}`); }
    },
  },
  {
    name: "forty on a Monday, one press each", most: 40,
    go: async (t) => { await forty(t); const seen = new Set(); for (let i = 0; i < 40; i++) { await still(t); seen.add(await say(t, "not_held")); } need(seen.size === 40 && await now(t) === "", `${seen.size} judged, then ${await now(t)}`); },
  },
];
