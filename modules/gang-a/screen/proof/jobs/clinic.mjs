/** The clinic tool in a real browser (`proof/jobs.mjs`). */
export const kind = "clinic";
export const subject = "p-invented-3";
export const input = { student: subject, day: "2027-01-11" };
// State 1 keeps via keys in the drawing (`view.presses = []`); State 3 uses the foot key (`make_n_on_lms`).
export const main = null;

const propose = (t, hidden) => t.service(([stu, hiddenFlag]) => {
  const s = gangA.service.jobs;
  s.beside.proposals = [{
    object: `student:${stu}`,
    rule: "clinic_from_wrong@1",
    value: { kind: "wrong_items", sources: ["lms:910000000004"], items: ["900000004004"] },
    reason: "clinic_from_wrong",
    hidden: hiddenFlag,
  }];
  s.tellBeside();
}, [subject, hidden]);

const ready = (t) => t.p.waitForFunction(() => gangA.page.desk.sheet.job.ready);
const stored = async (t) => { await t.press("take-clinic"); await t.p.waitForSelector(".st-chosen-ours"); await ready(t); };
/** The wrong items as the learning system draws them: the problem black, below it the answer blue. The problems are made up. */
const pictures = (t) => t.p.evaluate(() => {
  gangA.service.card = (item) => {
    const lines = ["다음 중 옳은 것을 고르시오.", "① 2    ② 3    ③ 4", "④ 5    ⑤ 6"].slice(0, 2 + (Number(String(item).slice(-1)) % 2)), top = lines.length * 25 + 30, tall = top + 60;
    const row = (text, y, ink) => '<text x="1" y="' + y + '" font-size="15.5" fill="' + ink + '">' + text + "</text>";
    return "data:image/svg+xml," + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="320" height="' + tall + '" viewBox="0 0 320 ' + tall + '" font-family="serif"><rect width="320" height="' + tall + '" fill="#fff"/>' + lines.map((x, i) => row(x, 18 + i * 25, "#111")).join("") + row("정답 : ③", top + 18, "#00f") + row("해설 : 두 수를 비교합니다.", top + 43, "#00f") + "</svg>");
  };
  gangA.page.desk.touch();
});
/** What prints is shown to its last line, and nothing of the answer with it. */
const cutRight = async (t) => {
  await pictures(t); await t.p.waitForFunction((blue) => [...document.querySelectorAll(".q-part.prints img")].filter((i) => i.src.includes(blue)).length === document.querySelectorAll(".q").length, encodeURIComponent("정답"));
  const off = await t.p.evaluate(async () => {
    const out = [];
    for (const e of document.querySelectorAll(".q-part.prints")) {
      const img = e.querySelector("img"); await img.decode();
      const shown = Math.round(e.getBoundingClientRect().height / (e.getBoundingClientRect().width / img.naturalWidth)), blue = img.naturalHeight - 60;
      if (shown > blue + 4 || shown < blue - 30) out.push(shown + " of " + blue);
    }
    return out;
  });
  if (off.length) throw new Error("the picture is cut wrong: " + off.join(", "));
};

/** Where the finger is: the middle of the n-th problem, or of a key. He presses there again without looking. */
const point = async (t, sel) => { const b = await t.p.locator(sel).first().boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2]; };
const at = (t, [x, y]) => (t.narrow ? t.p.touchscreen.tap(x, y) : t.p.mouse.click(x, y));
const struck = (t) => t.p.evaluate(() => [...document.querySelectorAll(".q.out")].length);
const must = (x, what) => { if (!x) throw new Error(what); };
/** One place strikes a problem out and takes the stroke back, however soon he presses again; nothing moves under his finger. */
const samePlace = async (t, sel) => {
  for (const ms of [200, 400, 900]) for (const n of [0, 1]) {
    await t.p.locator(`${sel} >> nth=${n}`).evaluate((e) => e.scrollIntoView({ block: "start" })); await t.p.waitForTimeout(700);
    await t.p.evaluate(() => { const i = document.querySelector(".tool-drawer .inside"); i.scrollTop -= 60; }); await t.p.waitForTimeout(100);
    const spot = await point(t, `${sel} >> nth=${n}`), tall = () => t.p.evaluate(() => Math.round(document.querySelector(".clinic-columns").getBoundingClientRect().height)), was = await tall();
    await at(t, spot); await t.p.waitForTimeout(ms);
    must(await struck(t) === 1, `${t.p.viewportSize().width}x${t.p.viewportSize().height}, ${await t.p.evaluate(([x, y]) => document.elementFromPoint(x, y)?.className, spot)}, ${ms} ms, problem ${n + 1}: ${await struck(t)} struck out after one press`);
    must(await tall() === was, `${ms} ms: the sheet moved`);
    await at(t, spot); await t.p.waitForTimeout(700);
    must(await struck(t) === 0, `${ms} ms, problem ${n + 1}: ${await struck(t)} struck out after the second press on the same place`);
  }
};

export const states = [
  { name: "same-place", go: async (t) => { await samePlace(t, ".q-take"); await at(t, await point(t, ".q-take")); await t.p.waitForTimeout(80); } },
  { name: "same-place-stored", go: async (t) => { await stored(t); await t.p.waitForTimeout(1600); await samePlace(t, ".q-take"); } },
  { name: "folded", go: async (t) => { await at(t, await point(t, ".q-take")); await ready(t); await t.see(); await t.p.waitForTimeout(400); must(await t.p.evaluate(() => { const s = document.querySelector(".tool-drawer .inside"); return s.scrollHeight <= s.clientHeight || document.querySelector(".q.out.fresh") === null; }), "scrolled on, the stroke has not folded"); } },
  { name: "settled-place", go: async (t) => {
    const spot = await point(t, '[data-press="take-clinic"]');
    await at(t, spot);
    for (const ms of [200, 400, 400]) { await t.p.waitForTimeout(ms); await at(t, spot); }
    must(await t.p.evaluate(() => gangA.page.desk.sheet?.job?.face.kind === "clinic" && document.querySelector('[data-press="choice-back"]') !== null), "a second press where he settled did something");
    const [a, b] = await t.p.evaluate(() => ['[data-press="choice-back"]', ".foot .main"].map((x) => { const r = document.querySelector(`.foot ${x.replace(".foot ", "")}`).getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom]; }));
    must(a[2] <= b[0] + 1 || a[3] <= b[1] + 1, "the way back lies where he settled");
  } },
  { name: "amended", go: async (t) => {
    await t.press("take-clinic"); await t.p.waitForTimeout(700); await t.press("take:900000004005"); await t.p.waitForTimeout(300);
    must(await t.p.evaluate(() => gangA.page.desk.outbox.waiting.filter((p) => p.do === "choose_clinic" && p.items.length === 3 && p.dropped.length === 1).length) === 1, "the stroke has not gone into the resting choice");
  } },
  { name: "one-more", go: async (t) => { await t.press("tray:similar_items"); await ready(t); await t.p.waitForTimeout(80); const n = await t.p.locator(".q").count(); await t.p.locator('[data-press^="more:"]').first().click(); await ready(t); await t.p.waitForTimeout(80); must(await t.p.locator(".q").count() === n + 1, "one more did not bring exactly one"); } },
  { name: "pictures", go: cutRight },
  { name: "answer", go: async (t) => { await cutRight(t); await t.press("answer:900000004005"); await t.p.waitForSelector(".q-part.blue"); await t.p.waitForTimeout(80); } },
  { name: "from", go: async (t) => { await t.press("from"); await t.p.waitForTimeout(80); } },
  { name: "older", go: async (t) => { await t.press("behind"); await t.p.waitForTimeout(80); } },
  { name: "struck-out", go: async (t) => { await t.press("take:900000004004"); await ready(t); await t.p.waitForTimeout(80); } },
  { name: "moment", go: async (t) => { await t.press("take-clinic"); await t.p.waitForSelector('[data-press="choice-back"]'); await t.p.waitForTimeout(80); } },
  { name: "chosen", go: async (t) => { await stored(t); await t.p.waitForTimeout(80); } },
  { name: "change", go: async (t) => { await stored(t); await t.p.locator('[data-press^="change-clinic:"]').first().click(); await t.p.waitForSelector('[data-press="cancel-change"]'); await ready(t); await t.press("take:900000004004"); await ready(t); await t.press("take-clinic"); await t.p.waitForTimeout(80); } },
  { name: "wrong-tray", go: async () => {} },
  { name: "hidden-proposal", go: async (t) => { await propose(t, true); await t.p.waitForTimeout(80); } },
  { name: "already-made", go: async (t) => {
    await t.service(() => { gangA.page.desk.sheet.job.set({ paper: "c-inv-made" }); });
    await t.p.waitForFunction(() => gangA.page.desk.sheet.job.ready);
    await t.p.waitForTimeout(80);
  } },
  { name: "similar-tray", go: async (t) => { await t.press("tray:similar_items"); await t.p.waitForTimeout(80); } },
  { name: "retest-tray", go: async (t) => { await t.press("tray:retest"); await t.p.waitForTimeout(80); } },
  { name: "weak-concept", go: async (t) => { await t.press("weak_concept"); await t.p.waitForTimeout(80); } },
  {
    name: "lms-make",
    go: async (t) => {
      await t.service(() => { gangA.page.desk.sheet.job.set({ paper: "c-try" }); });
      await t.p.waitForFunction(() => gangA.page.desk.sheet.job.ready);
      await t.p.waitForTimeout(80);
    },
  },
];

export const count = [
  {
    name: "wrong items to clinic",
    most: 1,
    go: async (t) => {
      await t.press("take-clinic");
      await t.p.waitForSelector(".st-chosen-ours");
    },
  },
  {
    name: "take one out",
    most: 2,
    go: async (t) => {
      await t.press("take:900000004004");
      await t.p.waitForFunction(() => gangA.page.desk.sheet.job.ready);
      await t.press("take-clinic");
      await t.p.waitForSelector(".st-chosen-ours");
    },
  },
  {
    name: "hidden proposal to clinic",
    most: 2,
    go: async (t) => {
      await propose(t, true);
      await t.p.waitForSelector('[data-press="reveal-proposal"]');
      await t.press("reveal-proposal");
      await t.p.waitForFunction(() => gangA.page.desk.sheet.job.ready);
      await t.p.waitForTimeout(650); // the key that settles comes up where "Fill" was, and rests 0.6 s under his finger (screen R13)
      await t.press("take-clinic");
      await t.p.waitForSelector(".st-chosen-ours");
    },
  },
  {
    name: "test with clinic already",
    // The older clinic lies behind today's problems; its own tag on the board opens it in front (then one press).
    most: 2,
    go: async (t) => {
      await t.press("behind");
      await t.p.waitForSelector(".st-made");
      await t.press("print-paper:c-inv-made");
    },
  },
  {
    name: "make 1 on the LMS",
    most: 1,
    go: async (t) => {
      await t.service(() => { gangA.page.desk.sheet.job.set({ paper: "c-try" }); });
      await t.p.waitForFunction(() => gangA.page.desk.sheet.job.ready);
      await t.see();
      await t.press("does:make_n_on_lms");
      await t.stands("queued");
    },
  },
];
