/** The bounds of the page and of the store are one: what a press may say, the store takes, in Korean too (three bytes a letter). */
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { z } from "zod";
import { bytesIn } from "../bounds.ts";
import { play } from "../invented/play.ts";
import { press, type Press } from "../messages/press.ts";
import { V7_PATH } from "../schema/build.ts";
import { memoryStore } from "../schema/try/rules.ts";
import { fromPress } from "../store/from-press.ts";

interface Form { type?: string; const?: unknown; enum?: unknown[]; pattern?: string; maxLength?: number; bytes?: number; key?: boolean; properties?: Record<string, Form>; items?: Form; anyOf?: Form[]; oneOf?: Form[]; additionalProperties?: Form | boolean }
const forms = new Map(press.options.map((o) => [o.shape.do.value as string, z.toJSONSchema(o, { io: "input" }) as Form]));
const actions = (JSON.parse(readFileSync(V7_PATH, "utf8")) as { action_types: Record<string, { parameters: Record<string, { max_bytes?: number }> }> }).action_types;

/** A text he types: neither a key nor a value of a list, a day, a number or a digest. */
const isText = (f: Form): boolean => f.type === "string" && f.const === undefined && !f.enum && !f.pattern && !f.key;
/** The same press with each of its texts as long as the page takes it, in Korean. */
function filled(f: Form, v: unknown): unknown {
  if (typeof v === "string") return isText(f) && v !== "" ? "가".repeat(Math.min(f.maxLength ?? Infinity, Math.floor((f.bytes ?? Infinity) / 3))) : v;
  if (Array.isArray(v)) return f.items ? v.map((x) => filled(f.items!, x)) : v;
  if (typeof v !== "object" || v === null) return v;
  return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, f.properties?.[k] ? filled(f.properties[k], x) : x]));
}
/** Where a press has texts, by their paths. */
function texts(f: Form, at = ""): string[] {
  if (isText(f)) return [at];
  return [...Object.entries(f.properties ?? {}).flatMap(([k, x]) => texts(x, `${at}.${k}`)), ...(f.items ? texts(f.items, `${at}[]`) : []), ...[...(f.anyOf ?? []), ...(f.oneOf ?? [])].flatMap((x) => texts(x, at))];
}

test("B1 a text as long as the page takes it is not too long for the store, in Korean, for every form of press", () => {
  const tooLong: string[] = [], fits = new Set<string>();
  play(memoryStore(), undefined, (p, c) => {
    const long = press.parse(filled(forms.get(p.do)!, p)) as Press, made = fromPress(long, c);
    if (!made.ok) return;
    const over = made.batch.actions.flatMap((a) => Object.entries(a.parameters).filter(([n, v]) => typeof v === "string" && bytesIn(v) > (actions[a.action_type]!.parameters[n]!.max_bytes ?? Infinity)).map(([n]) => `${p.do}: ${a.action_type}.${n}`));
    if (over.length) tooLong.push(...over); else fits.add(p.do);
  });
  expect([...new Set(tooLong)]).toEqual([]);
  // The day presses every form but this one (M5); its words are those of the decision and `why`.
  expect([...forms].filter(([n, f]) => texts(f).length && !fits.has(n)).map(([n]) => n)).toEqual(["retire_standard"]);
});

test("B2 every text of a press says its bound in bytes, and one letter more is refused by the page itself", () => {
  const unbound = [...forms].flatMap(([n, f]) => texts(f).map((at) => `${n}${at}`)).filter((at) => !/\.(saw|decided\.seen\[\]\.(value|what|key|revision))$/.test(at));
  const boundOf = (f: Form, path: string[]): Form => path.reduce<Form>((x, k) => (k === "[]" ? x.items! : x.properties![k]!), f);
  expect(unbound.filter((at) => { const [n, ...path] = at.replaceAll("[]", ".[]").split("."); return boundOf(forms.get(n!)!, path).bytes === undefined; })).toEqual([]);
  const remind = (text: string): boolean => press.safeParse({ do: "remind", tap: "tap-under-test", at: "2027-01-11T08:59:00Z", device: "pc", saw: {}, text, kind: "follow_up", due: "2027-01-12" }).success;
  // A reminder is of version 6: 600 bytes, that is 200 letters of Korean.
  expect([remind("가".repeat(200)), remind("가".repeat(201)), remind("a".repeat(600)), remind("a".repeat(601)), remind("")]).toEqual([true, false, true, false, false]);
});

test("B3 what is about a class with a long Korean name, and a thing of 200 Korean letters, fit the store as they fit the page (R54)", () => {
  const label = "가".repeat(100), subject = `class:${label}`, thing = "나".repeat(200);
  const first = { do: "name_first", tap: "tap-under-test", at: "2027-01-11T08:59:00Z", device: "pc", saw: {}, kind: "print" };
  expect([press.safeParse({ ...first, subject }).success, press.safeParse({ ...first, subject: `${subject}가가가` }).success]).toEqual([true, false]);
  const types = (JSON.parse(readFileSync(V7_PATH, "utf8")) as { object_types: Record<string, { properties: Record<string, { max_bytes?: number }> }> }).object_types;
  const bound = (type: string, name: string): number => types[type]!.properties[name]!.max_bytes!;
  expect(["effect", "effect_gate", "stray_effect"].map((t) => bound(t, "subject") >= bytesIn(subject))).toEqual([true, true, true]);
  expect(bound("effect", "thing")).toBeGreaterThanOrEqual(bytesIn(thing));
  // And the page takes no more than the store does.
  const of = (n: string, field: string): number | undefined => forms.get(n)!.properties![field]!.bytes;
  expect([of("name_first", "subject"), of("approve_text", "subject"), of("request_effect", "subject"), of("request_effect", "thing")]).toEqual([bound("effect_gate", "subject"), bound("effect", "subject"), bound("effect", "subject"), bound("effect", "thing")]);
});
