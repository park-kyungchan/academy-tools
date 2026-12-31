/** What belongs to the kit stands only in the kit. Outside the numbers may fall and never rise: whoever brings one down writes the new one here. */
import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

const screen = join(import.meta.dir, ".."), walk = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(d, e.name)) : [join(d, e.name)]));
const all = walk(screen).map((f) => relative(screen, f)).filter((f) => !/^(kit|kit\.(ts|css)|tests|proof)(\/|$)/.test(f)), read = (f: string): string => readFileSync(join(screen, f), "utf8");
const bare = (t: string): string => t.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|\s)\/\/.*$/gm, "$1");
const found = (f: string, what: RegExp): string[] => bare(read(f)).match(what) ?? [], count = (files: readonly string[], what: RegExp): number => files.reduce((n, f) => n + found(f, what).length, 0);
const COLOUR = /#[0-9a-fA-F]{6}\b|#[0-9a-fA-F]{3}\b|\brgba?\(|\bhsla?\(/g, SIZE = /\b\d*\.?\d+px\b/g, KOREAN = /\p{Script=Hangul}+/gu;
/** Words read on the screen stand in these: the table of the frame, the face of each job, the invented class. */
const wordFile = (f: string): boolean => f === "words.ts" || /^jobs\/[^/]+\.ts$/.test(f) || f.startsWith("invented/") || f === "transport/invented.ts";

test("the room: no css, no colour, no size as css, no Korean word, no three.js, and one door outward", () => {
  const room = all.filter((f) => f.startsWith("room/")), ts = room.filter((f) => f.endsWith(".ts"));
  expect(ts.length).toBeGreaterThan(20);
  expect(room.filter((f) => !f.endsWith(".ts"))).toEqual([]);
  expect(ts.filter((f) => found(f, COLOUR).some((c) => c !== "#ffffff"))).toEqual([]);
  expect(ts.filter((f) => /<style|insertRule|cssText/.test(read(f)))).toEqual([]);
  expect(ts.filter((f) => found(f, KOREAN).length > 0)).toEqual([]);
  expect(ts.filter((f) => /from "three|Material\b|BufferGeometry/.test(bare(read(f))))).toEqual([]);
  const out = ts.filter((f) => f !== "room/door.ts").flatMap((f) => [...read(f).matchAll(/from "(\.\.?\/[^"]+)"/g)].map((m) => `${f} -> ${relative(screen, join(screen, f, "..", m[1]!))}`)).filter((x) => !/ -> (kit\.ts|room\/.*)$/.test(x));
  expect(out).toEqual([]);
});
test("three.js is named in the kit and in the bench of the present look, and nowhere else", () => {
  expect(all.filter((f) => f.endsWith(".ts") && /from "three/.test(read(f)))).toEqual(["relief.ts"]);
});
test("outside the kit css files, raw colours, raw sizes and words may only become fewer", () => {
  const css = all.filter((f) => f.endsWith(".css")), ts = all.filter((f) => f.endsWith(".ts"));
  const now = { css: css.length, colours: count([...css, ...ts], COLOUR), sizes: count([...css, ...ts], SIZE), words: count(ts.filter((f) => !wordFile(f)), KOREAN) };
  const most = { css: 19, colours: 872, sizes: 4908, words: 392 };
  const more = Object.entries(now).filter(([k, n]) => n > most[k as keyof typeof most]).map(([k, n]) => `${k}: ${n}, at most ${most[k as keyof typeof most]}`);
  expect(more).toEqual([]);
});
