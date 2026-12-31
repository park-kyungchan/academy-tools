/**
 * Browser proof states and press counts for on_the_way (R72 to R74). The camera is the file chooser of the browser and gets a sheet that is
 * drawn here, nobody's. Nothing outside happens in this tool, so there is no main button: its own states and its counts are walked.
 */
export const kind = "on_the_way";
export const subject = "p-invented-3";
export const input = { student: subject, day: "2027-01-11" };
export const main = null;

const rest = (t, ms = 80) => t.p.waitForTimeout(ms), last = (t, how) => t.p.waitForFunction((x) => [...gangA.page.desk.said.values()].at(-1)?.how === x, how);
/** Papers of this pupil that were printed and wait for marks. */
const papers = async (t, n = 1) => { await t.service(([pupil, n]) => {
  gangA.service.jobs.on.rows(Array.from({ length: n }, (_, i) => ({
    part: "paper", student: pupil, key: `c-otw-proof-${i + 1}`, revision: `r-proof-${i + 1}`, about: `d-proof-${i + 1}`, label: i ? "Factors, second sheet" : "Unit 1 Practice Sheet",
    state: "printed", kind: "wrong_items", day: i ? "2027-01-04" : "2027-01-09", n: 1, text: `print-proof-${i + 1}`, early: 0, copied: 0, was: "",
  })), []);
  void gangA.page.desk.sheet.job.ask();
}, [subject, n]); await t.p.waitForFunction(() => gangA.page.desk.sheet.job.ready); };
const shoot = async (t) => {
  const picture = await t.p.evaluate(() => {
    const c = document.createElement("canvas"), g = c.getContext("2d"); c.width = 900; c.height = 1200; g.fillStyle = "#f6f3ea"; g.fillRect(0, 0, 900, 1200); g.fillStyle = "#222"; g.font = "34px sans-serif"; g.fillText("Unit 1 Practice Sheet", 60, 90);
    for (let i = 0; i < 10; i++) { const x = 60 + (i % 2) * 430, y = 170 + Math.floor(i / 2) * 200; g.fillText(`${i + 1}.  3x + ${i} = 12`, x, y); g.strokeStyle = "#c22"; g.lineWidth = 6; g.beginPath(); if (i === 1 || i === 4) { g.moveTo(x - 10, y + 25); g.lineTo(x + 60, y - 45); } else g.arc(x + 15, y - 10, 34, 0, 7); g.stroke(); }
    return c.toDataURL("image/png").split(",")[1];
  });
  const [chooser] = await Promise.all([t.p.waitForEvent("filechooser"), t.press("photo:take")]);
  await chooser.setFiles({ name: "sheet.png", mimeType: "image/png", buffer: Buffer.from(picture, "base64") });
  await t.p.waitForSelector(".otw-picture img");
  // A camera takes longer than this; the page lets no press through within 600 ms after one at the same place (REST_MS).
  await rest(t, 650);
};
const SHEET = "photo:keep:marked_sheet", back = (t) => t.p.locator('[data-press^="back:"]').first().click();
const N = "n:sheet:print-proof-1|", KEEP = "keep:sheet:print-proof-1";
/** From here on the store says no to one kind of press. */
const refuse = (t, what) => t.service((what) => { const s = gangA.service, a = s.answer.bind(s); s.answer = (p) => (p.do === what ? { is: "refused", tap: p.tap, code: "any_missing" } : a(p)); }, what);
const says = async (t, sel, word) => { const got = await t.p.locator(sel).first().textContent(); if (!word.test(got)) throw new Error(`${sel} says "${got}", not ${word}`); };

export const states = [
  { name: "book", go: (t) => rest(t) },
  { name: "typed", go: (t) => t.type("otw:text", "Needs a quick review of divisors") },
  { name: "too-long", go: async (t) => { await t.type("otw:text", "가".repeat(4001)); await rest(t); } },
  { name: "in-a-moment", go: async (t) => { await t.type("otw:text", "Needs a quick review of divisors"); await t.press("keep:thought"); await rest(t, 400); } },
  { name: "taken-back", go: async (t) => { await t.type("otw:text", "Needs a quick review"); await t.press("keep:talk"); await t.p.locator('[data-press^="back:"]').first().click(); await rest(t, 400); const now = await t.p.locator("textarea").inputValue(); if (now !== "Needs a quick review") throw new Error(`the words did not come back: ${now}`); } },
  { name: "read", go: async (t) => { await t.press("read:field_note:n-invented-1"); await rest(t); } },
  { name: "no-line", go: async (t) => { await t.service(() => gangA.service.setLine({ away: true })); await t.p.locator('[data-field="otw:text"]').fill("Kept in the tunnel"); await t.press("keep:thought"); await rest(t, 400); } },
  { name: "note-refused", go: async (t) => { await refuse(t, "keep_note"); await t.type("otw:text", "A note"); await t.press("keep:thought"); await last(t, "refused"); await rest(t); } },
  { name: "other-pupil", go: async (t) => { await t.press("for:p-invented-1"); await rest(t, 200); await says(t, ".top h2", /Vega|베가/); } },
  { name: "others", go: async (t) => { await t.press("for:p-invented-1"); await rest(t, 200); await t.press("others"); await rest(t); } },
  { name: "no-pupil", go: async (t) => { await t.press("for:"); await rest(t, 200); } },
  { name: "voice-disclosure", go: async (t) => { await t.press("voice:start"); await rest(t); } },
  { name: "photo", go: async (t) => { await shoot(t); } },
  { name: "photo-sheet", go: async (t) => { await papers(t); await shoot(t); if (await t.p.locator('.otw-pad').count()) throw new Error("the pad stands before he has said what it is"); await t.press(SHEET); await t.press(`${N}2`); await rest(t); } },
  { name: "all-right-in-a-moment", go: async (t) => { await papers(t); await shoot(t); await t.press(SHEET); await t.press(KEEP); await rest(t, 200); } },
  { name: "all-right-taken-back", go: async (t) => { await papers(t); await shoot(t); await t.press(SHEET); await t.press(KEEP); await rest(t); await t.p.locator('.otw-marks [data-press^="back:"]').click(); await rest(t); await t.p.waitForSelector('.otw-pad'); } },
  { name: "photo-taken-back", go: async (t) => { await shoot(t); await t.press("photo:keep:other"); await back(t); await rest(t); await t.p.waitForSelector('.otw-kinds'); } },
  { name: "photo-which", go: async (t) => { await papers(t, 2); await shoot(t); await t.press(SHEET); await rest(t); } },
  { name: "photo-opened", go: async (t) => { await shoot(t); await t.press("photo:keep:other"); await t.press("photo:away"); await t.p.locator('[data-press^="photo:open:"]').first().click(); await rest(t); const w = await t.p.evaluate(() => document.querySelector(".otw-open img").clientWidth / document.querySelector(".otw-open").clientWidth); if (w < 0.85) throw new Error(`the photo opens at ${w} of the width`); } },
  { name: "of-another", go: async (t) => { await t.type("otw:text", "Family news of Mira"); await t.press("keep:talk"); await t.press("for:p-invented-1"); await rest(t, 300); await t.p.waitForSelector('.otw-near [data-press^="back:"]'); } },
  { name: "begun-for-another", go: async (t) => { await t.type("otw:text", "Begun for Mira"); await t.press("for:p-invented-1"); await rest(t, 200); await t.p.waitForSelector('[data-press^="bring:"]'); } },
  { name: "heard-after-typing", go: async (t) => { await t.type("otw:text", "Typed first, and long enough for more than one line of the paper"); await t.press("for:p-invented-1"); await t.press("for:p-invented-3"); await rest(t); if (await t.p.evaluate(() => document.activeElement?.localName === "textarea")) throw new Error("the field keeps the keyboard after a press"); } },
  { name: "nobody-typed", go: async (t) => { await t.press("for:"); await t.type("otw:text", "Nobody yet"); await rest(t); } },
  { name: "long-slip", go: async (t) => { await t.type("otw:text", "A long talk on homework and the exam. ".repeat(14)); await t.press("keep:talk"); await rest(t, 400); const seen = await t.p.evaluate(() => { const k = document.querySelector('[data-press^="back:"]').getBoundingClientRect(), i = document.querySelector(".tool-drawer .inside").getBoundingClientRect(); return k.top >= i.top - 1 && k.bottom <= i.bottom + 1; }); if (!seen) throw new Error("the key that takes it back is out of sight"); } },
  { name: "photo-large", go: async (t) => { await shoot(t); await t.press("photo:big"); await rest(t); } },
  { name: "photo-kept", go: async (t) => { await shoot(t); await t.press("photo:keep:other"); await last(t, "kept"); await rest(t); } },
  { name: "photo-refused", go: async (t) => { await refuse(t, "keep_photo"); await shoot(t); await t.press("photo:keep:other"); await last(t, "refused"); await rest(t); } },
  { name: "marks-refused", go: async (t) => { await refuse(t, "mark_paper"); await papers(t); await shoot(t); await t.press(SHEET); await t.press(`${N}2`); await t.press(KEEP); await last(t, "refused"); await rest(t); await says(t, ".otw-photo figcaption", /Kept|저장됨/); await says(t, ".otw-marks", /Not kept|Not saved|저장 안 됨/); } },
];

export const count = [
  { name: "a thought", most: 1, go: async (t) => { await t.type("otw:text", "Ask again about factors next lesson"); await t.press("keep:thought"); await last(t, "kept"); } },
  { name: "a thought for another pupil", most: 2, go: async (t) => { await t.press("for:p-invented-1"); await t.type("otw:text", "Asked about the exam"); await t.press("keep:talk"); await last(t, "kept"); } },
  { name: "a photo of a page of contents", most: 2, go: async (t) => { await shoot(t); const id = await t.p.locator('[data-press^="photo:keep:contents_page:"]').first().getAttribute("data-press"); await t.press(id); await last(t, "kept"); } },
  { name: "a photo of a marked sheet with two wrong numbers", most: 5, go: async (t) => { await papers(t); await shoot(t); await t.press(SHEET); await t.press(`${N}2`); await t.press(`${N}5`); await t.press(KEEP); await t.p.waitForFunction(() => [...gangA.page.desk.said.values()].filter((s) => s.how === "kept" && ["keep_photo", "mark_paper"].includes(s.press.do)).length === 2); } },
  { name: "a slip is read", most: 1, go: async (t) => { await t.press("read:field_note:n-invented-1"); await last(t, "kept"); } },
];
