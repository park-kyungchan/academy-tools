/**
 * An invented job that no part knows: the pattern for `contract/job/kinds/<job>.ts` as the page meets it. The pupil draws the sky of the
 * evening, and the map goes up to an observatory that does not exist. It hangs only in the page that tries the invented class.
 */
import { z } from "zod";
import type { Draft, JobKind } from "../../../contract/job/kind.ts";
import type { View, ViewBlock } from "../../../contract/messages/api.ts";
import { textWidth } from "../../../contract/rules.ts";

const input = z.object({ student: z.string().min(1), day: z.string(), note: z.string().optional() });
const facts = z.object({ name: z.string(), stars: z.array(z.string()), there: z.string(), /** An evening with clouds: too many sheets for one look. */ long: z.boolean() });
const edits = z.object({ text: z.string().optional(), without: z.array(z.string()).optional() });
export interface Content { title: string; text: string; stars: string[] }
type I = z.infer<typeof input>; type F = z.infer<typeof facts>; type E = z.infer<typeof edits>;
export const LIMIT = 80;

const derive = (i: I, f: F, e: E): Draft<Content> => {
  const text = e.text ?? "Seen from the roof, wind from the west.", stars = f.stars.filter((s) => !(e.without ?? []).includes(s));
  return {
    subject: i.student, student: i.student, thing: "", day: i.day, recipient: "observatory", content: { title: f.name, text, stars }, base: f.there,
    stops: [...(text.trim() ? [] : ["text_empty"]), ...(textWidth(text) > LIMIT ? ["text_too_long"] : [])], decisions: [], sittings: [],
  };
};
const view = (d: Draft<Content>, size: "pc" | "phone"): View => {
  const off = d.stops[0], blocks: ViewBlock[] = [
    { is: "text", word: "star_map.to", text: `The observatory on the hill, ${d.day}` }, { is: "text", word: "star_map.sky", text: d.content.title },
    { is: "list", word: "star_map.stars", lines: d.content.stars.map((s, n) => ({ text: s, ...(n === 0 ? { mark: "good" as const } : {}) })) },
    { is: "edit", word: "star_map.words", field: "text", text: d.content.text, limit: LIMIT, counts: "width" },
    { is: "meter", word: "star_map.stars", n: d.content.stars.length, of: 12 },
    { is: "compare", word: "star_map.before", his: d.content.text, there: d.base, lines: [{ text: "Seen on the roof at nine" }] },
  ];
  const each = size === "phone" ? 4 : 10, pages: View["pages"] = [];
  for (let n = 0; n < blocks.length; n += each) pages.push({ blocks: blocks.slice(n, n + each) });
  return { title: "star_map", pages, presses: [{ word: "star_map.send", does: "approve_text", ...(off ? { off } : {}) }, { word: "star_map.both", does: "note_and_send", ...(off ? { off } : {}) }, { word: "star_map.less", does: "less" }] };
};
const f: F = { name: "Winter evening, looking south", stars: ["Sirius", "Procyon", "Betelgeuse", "Rigel", "Aldebaran", "Capella"], there: "Clouds, nothing drawn.", long: false }, i: I = { student: "p-invented-1", day: "2027-01-11" };
const fixture = (more: Partial<F>, e: E, stops: string[], ends: "confirmed" | "refused" | "stopped" | "uncertain") => ({ input: i, facts: { ...f, ...more }, edits: e, stops, ends });

export const starMap = {
  id: "star_map", input, facts, edits, reads: () => [], derive, view, effects: [],
  press: (x: I, d: Draft<Content>) => ({ do: "approve_text", kind: "cism", subject: x.student, student: x.student, day: d.day, recipient: d.recipient, content: d.content, decisions: [], sittings: [], sees: [] }),
  fixtures: { ok: fixture({}, {}, [], "confirmed"), refused: fixture({}, { text: "" }, ["text_empty"], "stopped"), drift: fixture({ there: "Somebody else drew the Plough." }, {}, [], "refused"), unverified: fixture({}, {}, [], "uncertain") },
} as unknown as JobKind;
