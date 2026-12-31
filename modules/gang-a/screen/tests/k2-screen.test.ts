/** The screen and the device where the jobs lacked something: the bytes of a photo, a voice that fails, the number on a button, the way on. */
import { expect, test } from "bun:test";
import { madeUpDevice } from "../../contract/device/made-up.ts";
import { PUPILS } from "../../contract/invented/class.ts";
import type { PressAnswer } from "../../contract/messages/api.ts";
import { press as pressForm, type Press } from "../../contract/messages/press.ts";
import type { Node0 } from "../dom.ts";
import type { OpenJob } from "../job.ts";
import { Outbox } from "../outbox.ts";
import { standOf, type Stand } from "../stand.ts";
import { foot } from "../views/foot.ts";

const wait = (ms = 5): Promise<void> => new Promise((r) => setTimeout(r, ms));
const until = async (f: () => boolean | Promise<boolean>): Promise<void> => { for (let i = 0; i < 400 && !(await f()); i++) await wait(); expect(await f()).toBe(true); };
const digest = "5".repeat(64);
const photo = (tap: string): Press => pressForm.parse({ do: "keep_photo", tap, at: "2027-01-11T09:00:00Z", device: "phone", saw: {}, kind: "marked_sheet", student: PUPILS.rigel.key, digest });
const kept = (p: Press): PressAnswer => ({ is: "kept", tap: p.tap, again: false, seq: 1, revisions: {} });

test("R73 the bytes of a photo lie on the device until they and the press have arrived, and go first", async () => {
  const device = madeUpDevice(), order: string[] = [], answered: string[] = [];
  let up = false;
  const line = {
    putPhoto: async (d: string, file: Blob) => { if (!up) throw new Error("away"); order.push(`bytes ${d === digest} ${await file.text()}`); },
    press: async (p: Press) => { order.push(p.do); return kept(p); }, outbox: async (l: readonly Press[]) => l.map(kept), here: async () => { if (!up) throw new Error("away"); },
  };
  const out = new Outbox(device, line, { answer: (p) => void answered.push(p.do), change: () => {} });
  const taken = photo("tap-k2-photo");
  out.carry(taken, new Blob(["pixels"]));
  out.add(taken);
  await until(() => !out.line);
  expect([order, answered, (await device.files.get(digest)).here]).toEqual([[], [], true]);
  // A page that was closed meanwhile: the next one finds both and sends both.
  out.close();
  up = true;
  const next = new Outbox(device, line, { answer: (p) => void answered.push(p.do), change: () => {} });
  await next.start();
  await until(() => answered.length === 1);
  expect(order).toEqual(["bytes true pixels", "keep_photo"]);
  await until(async () => !(await device.files.get(digest)).here);
});

test("R73 a device that keeps no bytes still sends them while the page is open", async () => {
  const device = madeUpDevice({ without: ["files"] }), order: string[] = [];
  const out = new Outbox(device, { putPhoto: async () => void order.push("bytes"), press: async (p) => { order.push(p.do); return kept(p); }, outbox: async (l) => l.map(kept), here: async () => {} }, { answer: () => {}, change: () => {} });
  const taken = photo("tap-k2-memory");
  out.carry(taken, new Blob(["pixels"]));
  out.add(taken);
  await until(() => order.length === 2);
  expect(order).toEqual(["bytes", "keep_photo"]);
});

test("R72 a voice that fails after it began says so", () => {
  const why: string[] = [];
  expect(madeUpDevice({ deaf: "not_allowed" }).voice("ko-KR", () => {}, (w) => why.push(w)).here).toBe(true);
  expect(why).toEqual(["not_allowed"]);
});

/** A tool that waits for his press, as much of it as the foot reads. */
const tool = (off: string | undefined, line?: object): OpenJob => {
  const desk = { word: (c: string, fill: Record<string, unknown> = {}) => (c === "save_n_fields" ? "Save {n} fields" : c).replace(/\{(\w+)\}/g, (_, k: string) => String(fill[k] ?? "")), restores: [], strays: [], outbox: { line: true }, device: { online: () => true }, kind: "pc", gateOf: () => ({ state: "open", confirmed: 1, subject: "" }), board: { store: "here" }, nameOf: (k: string) => k, settings: { button_places: {} }, progress: new Map(), cancelLeft: () => 0, toldAt: () => "" };
  return { desk, face: { kind: "study_report", effects: ["study_report"], next: () => ({ word: "alimtalk", go: () => {} }) }, line, said: undefined, answer: { press: { do: "approve_text", kind: "study_report" } }, ready: true, reading: false, leave: null, about: "p", tap: "", typed: new Map(), stopped: "", chained: false,
    shown: { view: { presses: [{ word: "save_n_fields", does: "approve_text", fill: { n: 9 }, ...(off ? { off } : {}) }] } }, off: () => off ?? "", press: () => {} } as unknown as OpenJob;
};
const keys = (s: Stand): string[] => s.keys.map((k) => k.id);

test("R48 where the report exists already the message is offered, whether the draft or the store says so", () => {
  expect(keys(standOf(tool(undefined)))).not.toContain("next");
  expect(keys(standOf(tool("study_report_already_created")))).toContain("next");
  expect(keys(standOf(tool(undefined, { effect: "e", kind: "study_report", state: "refused", code: "study_report_already_created", ask: "nothing", day: "" })))).toContain("next");
});

test("R63 the main button says the number", () => {
  const job = tool(undefined), all = (n: unknown): Node0[] => (Array.isArray(n) ? n.flatMap(all) : typeof n === "object" && n !== null && "tag" in n ? [n as Node0, ...all((n as Node0).children)] : []);
  const words = (n: unknown): string => (Array.isArray(n) ? n.map(words).join(" ") : typeof n === "string" ? n : typeof n === "object" && n !== null && "children" in n ? words((n as Node0).children) : "");
  const button = all(foot(job, standOf(job))).find((n) => n.props["data-press"] === "does:save_n_fields")!;
  expect(words(button).trim()).toBe("Save 9 fields");
});
