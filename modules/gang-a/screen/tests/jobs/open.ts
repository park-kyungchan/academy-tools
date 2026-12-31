/** What every test of a job begins with: the invented class with this job in it, its drawer, and how to press in it. A part copies nothing of this. */
import { madeUpDevice } from "../../../contract/device/made-up.ts";
import type { JobKind } from "../../../contract/job/kind.ts";
import type { Press } from "../../../contract/messages/press.ts";
import { press as pressForm } from "../../../contract/messages/press.ts";
import { Desk } from "../../desk.ts";
import type { Node0 } from "../../dom.ts";
import { exampleOf, FACES } from "../../faces.ts";
import type { Face } from "../../frame.ts";
import { inventedBoard } from "../../invented/make.ts";
import type { OpenJob } from "../../job.ts";
import { layoutOf } from "../../layout.ts";
import { standOf, type Stand } from "../../stand.ts";
import { InventedClass } from "../../transport/invented.ts";
import { drawer } from "../../views/rest.ts";
import { bringWords } from "../../words.ts";

export const wait = (ms = 5): Promise<void> => new Promise((r) => setTimeout(r, ms));
export async function until(f: () => boolean, what = "", ms = 2000): Promise<void> { for (const end = Date.now() + ms; Date.now() < end;) { if (f()) return; await wait(); } throw new Error(`never so: ${what || f.toString()}`); }
export const all = (n: unknown): Node0[] => (Array.isArray(n) ? n.flatMap(all) : typeof n === "object" && n !== null && "tag" in n ? [n as Node0, ...all((n as Node0).children)] : []);
export const text = (n: unknown): string => (Array.isArray(n) ? n.map(text).join(" ") : typeof n === "string" ? n : typeof n === "object" && n !== null && "children" in n ? [String((n as Node0).props["value"] ?? ""), text((n as Node0).children)].filter(Boolean).join(" ") : "");

export interface Bench { desk: Desk; page: InventedClass; device: ReturnType<typeof madeUpDevice>; sent: Press[]; clock: { ms: number }; tool: (subject: string, input: object) => Promise<Tool> }
export interface Tool {
  job: OpenJob; stand: () => Stand; /** The whole drawer as it is drawn now, and all its words. */ drawn: () => Node0[]; says: () => string;
  /** By its `data-press`; the reason when it is off. */ press: (id: string) => string; off: (id: string) => string | undefined; look: () => void;
}
export async function bench(o: { faces?: readonly Face[]; kinds?: readonly JobKind[]; page?: InventedClass; device?: ReturnType<typeof madeUpDevice>; size?: "pc" | "phone"; clock?: { ms: number } } = {}): Promise<Bench> {
  const page = o.page ?? new InventedClass(inventedBoard(), exampleOf, undefined, o.kinds ?? []), device = o.device ?? madeUpDevice(), clock = o.clock ?? { ms: Date.parse("2027-01-11T09:30:00Z") }, sent: Press[] = [], answer = page.answer.bind(page), faces = [...FACES, ...(o.faces ?? [])];
  page.answer = (p) => { sent.push(pressForm.parse(p)); return answer(p); };
  bringWords(faces);
  const desk = new Desk(page, device, () => {}, () => clock.ms);
  desk.faces = faces; desk.kind = o.size ?? "pc";
  await desk.open();
  const l = desk.kind === "pc" ? { width: 1280, height: 800, fold: "flat" as const } : { width: 360, height: 760, fold: "flat" as const };
  const tool = async (subject: string, input: object): Promise<Tool> => {
    const kind = (o.faces ?? [])[0]!.kind, job = (await desk.openJob(kind, subject, input))!, drawn = (): Node0[] => { desk.sheet = { is: "job", job }; return all(drawer(desk, layoutOf(l, { text_px: 18, parts_scale: 1, pupils: 3 }))); };
    const key = (id: string): Node0 | undefined => drawn().find((n) => n.props["data-press"] === id);
    const off = (id: string): string | undefined => { const k = key(id); if (!k) return "not there"; const label = String(k.props["aria-label"] ?? ""), name = text(all(k).find((n) => n.tag === "span" && n.props.class === undefined)); return k.props["aria-disabled"] ? label.slice(name.length + 2) || "off" : undefined; };
    return {
      job, drawn, off, stand: () => standOf(job), says: () => text(drawn()[0]).replace(/\s+/g, " "), look: () => job.saw(job.shown!.view.pages.flatMap((p) => p.blocks).map((_, i) => i)),
      press: (id) => { const why = off(id); if (why === undefined) key(id)!.props.press!(); return why ?? ""; },
    };
  };
  return { desk, page, device, sent, clock, tool };
}
