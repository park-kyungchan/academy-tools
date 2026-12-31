/** Browser proof states and press counts for alimtalk (R46 to R48). */
import { lay, open as undone, says } from "../parent.mjs";
export const kind = "alimtalk";
export const subject = "p-invented-1";
export const input = { student: subject, day: "2027-01-11" };
export const main = "send_message";
/** Sent from the PC only; the phone reads it. */
export const pcOnly = true;

const open = (t) => t.service(() => { gangA.service.jobs.open("alimtalk", "open"); });
/** The key that sent it is gone: nothing on the drawer could send it a second time. */
const gone = async (t) => { if (await t.p.locator('[data-press="does:send_message"]').count()) throw new Error("the message can be pressed again"); };
const send = async (t) => { await open(t); await t.see(); await t.begin(); await t.stands("queued"); await gone(t); };

export const states = [
  {
    name: "already-sent",
    go: async (t) => {
      await t.service(() => {
        const j = gangA.page.desk.sheet.job;
        gangA.service.jobs.lines.set("e-sent-proof", {
          effect: "e-sent-proof",
          kind: "alimtalk",
          job: "alimtalk",
          subject: j.subject,
          thing: "",
          day: j.day,
          state: "refused",
          code: "alimtalk_already_sent",
          cancel_s: 0,
          ahead: 0,
          ask: "nothing",
          sheets_total: 0,
          stop_printer_first: false,
          printer: "",
        });
        gangA.service.jobs.step("e-sent-proof", { state: "refused", code: "alimtalk_already_sent" });
      });
      await t.p.waitForTimeout(60); await gone(t);
    },
  },
  { name: "record-differs", go: async (t) => { await lay(t, { created: true }); await says(t, ["The record says otherwise by now", "지금 일지는 다릅니다"]); } },
  { name: "two-records", go: async (t) => { await lay(t, { created: true, two: true }); if (await t.p.locator(".rp-page").count()) throw new Error("one of two records stands there as the parent's page"); } },
  { name: "no-report", go: async (t) => { await lay(t, {}); if (await t.p.locator(".rp-page").count()) throw new Error("a page stands there and no report is on the LMS"); } },
  { name: "counting-60", go: async (t) => { await send(t); await t.step({ state: "queued", cancel_s: 60 }); await t.stands("counting"); await gone(t); } },
  {
    // While one counts he goes on: the other two lie in the head of the next tool, by name, each with its key; closed, each on its pupil's bed.
    name: "counting-next", go: async (t) => { await undone(t, [["report", "p-invented-2"]]); await send(t); await t.step({ state: "queued", cancel_s: 48 }); await t.stands("counting"); if (!(await t.p.locator('[data-press="stand:next"]').count())) throw new Error("no way on while it counts"); },
  },
  {
    name: "counting-elsewhere", go: async (t) => {
      await undone(t, [["report", "p-invented-2"]]); await send(t); await t.step({ state: "queued", cancel_s: 48 }); await t.stands("counting"); await t.p.waitForTimeout(650); await t.press("stand:next");
      await t.p.waitForFunction(() => gangA.page.desk.sheet.job.subject === "p-invented-2"); await t.p.waitForSelector(".tool-drawer .top .leaving"); await t.p.waitForTimeout(80);
    },
  },
  {
    name: "counting-board", go: async (t) => {
      await send(t); await t.step({ state: "queued", cancel_s: 48 }); await t.stands("counting"); await t.p.keyboard.press("Escape"); await t.p.waitForSelector(".leaving"); await t.p.waitForTimeout(700); await t.press(await t.p.locator('[data-press^="going-back:"]').first().getAttribute("data-press"));
      await t.p.waitForFunction(() => [...gangA.service.jobs.lines.values()].some((l) => l.kind === "alimtalk" && l.state === "cancelled")); await t.p.waitForFunction(() => !document.querySelector(".leaving"), null, { timeout: 2000 }).catch(() => { throw new Error("what was taken back goes on counting"); });
    },
  },
  {
    name: "left-out", go: async (t) => {
      await open(t); await t.see(); await t.press("rp:leave"); await t.p.waitForSelector('[data-press="rp:leave-back"]'); await gone(t); await says(t, ["Vega", "베가"]);
      if (!(await t.p.locator(".tool-drawer").count())) throw new Error("the drawer shut without a word");
    },
  },
  { name: "left-out-back", go: async (t) => { await open(t); await t.see(); await t.press("rp:leave"); await t.p.waitForSelector('[data-press="rp:leave-back"]'); await t.p.waitForTimeout(650); await t.press("rp:leave-back"); await t.p.waitForSelector('[data-press="rp:leave"]'); } },
  { name: "sent", go: async (t) => { await send(t); await t.step({ state: "sending" }); await t.step({ state: "confirmed" }); await t.stands("confirmed"); await t.p.waitForTimeout(400); await gone(t); } },
  { name: "uncertain-no-resend", go: async (t) => { await send(t); await t.step({ state: "uncertain", code: "not_known_there" }); await t.stands("uncertain"); await gone(t); } },
];

export const count = [
  { name: "send message", most: 1, go: async (t) => { await open(t); await t.see(); if (t.narrow) return gone(t); await t.press("does:send_message"); await t.stands("queued"); } },
];
