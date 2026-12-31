/** The files of the page on the device: the server first, its own files only, and none for whoever is not let in. */
import { expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build } from "../build.ts";
import { answer, fileOf, type Shelf } from "../shell.ts";

const O = "https://gang-a.invalid";
function shelf(has: Record<string, string> = {}): Shelf & { has: Record<string, string> } {
  const s = { has: { ...has }, get: async (p: string) => (s.has[p] === undefined ? undefined : new Response(s.has[p])), put: async (p: string, r: Response) => { s.has[p] = await r.text(); }, clear: async () => { s.has = {}; } };
  return s;
}
const says = (status: number, text = "") => () => Promise.resolve(new Response(text, { status })), gone = () => Promise.reject(new TypeError("no line"));

test("no answer of the service is ever kept, nor anything that is not read from the page's own address", () => {
  for (const p of ["/api/board?part=1", "/api/settings", "/api/events?part=1", "/api/card/x"]) expect(fileOf("GET", O + p, O, false)).toBeNull();
  expect([fileOf("POST", `${O}/page.js`, O, false), fileOf("GET", "https://other.invalid/page.js", O, false)]).toEqual([null, null]);
  expect([fileOf("GET", `${O}/page.js`, O, false), fileOf("GET", `${O}/?look=bench`, O, true)]).toEqual(["/page.js", "/"]);
});
test("with a line the server's file counts and is kept anew", async () => {
  const s = shelf({ "/page.js": "old" });
  expect(await (await answer("/page.js", says(200, "new"), s)).text()).toBe("new"); expect(s.has["/page.js"]).toBe("new");
  expect((await answer("/none.js", says(404), s)).status).toBe(404); expect(s.has["/none.js"]).toBeUndefined();
});
test("without a line, with nothing behind the proxy, or when it hangs, the kept file is given", async () => {
  for (const ask of [gone, says(502), says(503), () => new Promise<Response>(() => {})]) expect(await (await answer("/", ask, shelf({ "/": "page" }), 30)).text()).toBe("page");
  await expect(answer("/", gone, shelf(), 30)).rejects.toThrow("no line"); expect((await answer("/", says(502), shelf(), 30)).status).toBe(502);
});
test("who is not let in: nothing stays", async () => { const s = shelf({ "/": "page" }); expect((await answer("/", says(403), s)).status).toBe(403); expect(s.has).toEqual({}); });
test("the built page brings its keeper, with every file it cannot open without, and another page is another version", async () => {
  const dir = mkdtempSync(join(tmpdir(), "gang-a-shell-"));
  try {
    await build(dir, false);
    const js = readFileSync(join(dir, "shell.js"), "utf8");
    for (const f of ["page.js", "look.css", "relief.js", "room.js"]) { expect(js).toContain(`/${f}`); expect(existsSync(join(dir, f))).toBe(true); }
    expect(/version:"[0-9a-f]{16}"/.test(js)).toBe(true); expect(js).not.toContain("SHELL");
    // A browser takes it as a plain script: with one `export` in it nothing is ever kept.
    expect(() => new Function(js)).not.toThrow();
  } finally { rmSync(dir, { recursive: true, force: true }); }
}, 60_000);
