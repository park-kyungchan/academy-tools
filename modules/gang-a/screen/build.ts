/**
 * Builds the page.
 *
 *   bun screen/build.ts <directory>            index.html, page.js, relief.js, room.js, shell.js, look.css and the fonts, for the service
 *   bun screen/build.ts <directory> --one      gang-a.html: all in one file, with the invented class, opens by itself
 *
 * The directory is always named: what is built has no place in the repository.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { WORDS } from "../contract/words.ts";
import { FACES } from "./faces.ts";
import { jobFiles } from "./jobs-found.ts";
import sky from "./invented/sky-sheet/face.ts";
import invented from "./invented/star-map/face.ts";
import { SCREEN_WORDS } from "./words.ts";
import { GA } from "./views/head.ts";

const here = import.meta.dir;
/** The page cannot read a directory: in place of `jobs-found.ts` it gets the imports of what lies in `jobs/` now. */
const found: Bun.BunPlugin = { name: "jobs-found", setup(b) { b.onLoad({ filter: /[\\/]screen[\\/]jobs-found\.ts$/ }, () => ({ loader: "ts", contents: `${jobFiles().map((f, i) => `import j${i} from ${JSON.stringify(`./jobs/${f}`)};`).join("\n")}\nexport const jobFiles = () => [];\nexport const FOUND = [${jobFiles().map((_, i) => `j${i}`).join(", ")}];\n` })); } };
/** The one sheet of the board, behind it that of each job, and last that of the kit, which counts only for the look `bench`. */
export function styles(one: boolean): string {
  const dir = join(here, "jobs"), own = existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith(".css")).sort().map((f) => join(dir, f)) : [];
  return [join(here, "look.css"), join(here, "tools.css"), ...own, join(here, "kit.css"), join(here, "kit/days.css"), ...(one ? [join(here, "invented/star-map/face.css")] : [])].map((f) => readFileSync(f, "utf8")).join("\n");
}
async function bundle(entry: string, define: Record<string, string> = {}, format: "esm" | "iife" = "esm"): Promise<string> {
  const r = await Bun.build({ define, plugins: [found], entrypoints: [join(here, entry)], target: "browser", format, minify: true });
  if (!r.success) throw new AggregateError(r.logs, `cannot build ${entry}`);
  return r.outputs[0]!.text();
}

/** The slices of a font that hold letters he can meet: all of the words, and for text every common syllable. */
const FONTS = ["@fontsource/do-hyeon/400.css", "@fontsource/ibm-plex-sans-kr/500.css", "@fontsource/ibm-plex-sans-kr/700.css"];
function slices(css: string, keep: ((point: number) => boolean) | null): { face: string; file: string }[] {
  const dir = dirname(css);
  return [...readFileSync(css, "utf8").matchAll(/@font-face \{[^}]*\}/g)].flatMap(([face]) => {
    const file = /url\((\.\/files\/[^)]+\.woff2)\)/.exec(face)?.[1], ranges = [...(/unicode-range: ([^;]+)/.exec(face)?.[1] ?? "").matchAll(/U\+([0-9a-f]+)(?:-([0-9a-f]+))?/gi)].map((m) => [parseInt(m[1]!, 16), parseInt(m[2] ?? m[1]!, 16)] as const);
    if (!file || (keep && !ranges.some(([a, b]) => { for (let p = a; p <= b; p++) if (keep(p)) return true; return false; }))) return [];
    return [{ face: face.replace(/src: [^;]+;/, "src: url(FILE) format('woff2');"), file: join(dir, file) }];
  });
}

const icon = `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect x="3" y="8" width="58" height="46" rx="6" fill="#2c5a4d" stroke="#b98a4e" stroke-width="3"/><path d="${GA}" fill="none" stroke="#f7f6ea" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/></svg>`)}`;
const shell = (head: string, scripts: string): string => readFileSync(join(here, "index.html"), "utf8").replace("<!--head-->", () => `<link rel="icon" href="${icon}">\n${head}`).replace("<!--scripts-->", () => scripts);
/** Inside a script element nothing may look like its end. */
const inline = (js: string): string => js.replaceAll("</script", "<\\/script").replaceAll("<!--", "<\\!--");

export async function build(to: string, one: boolean): Promise<string> {
  mkdirSync(to, { recursive: true });
  const css = styles(one), [page, relief, room] = await Promise.all([bundle(one ? "try.ts" : "main.ts"), bundle("relief.ts"), bundle("kit/scene.ts")]);
  if (one) {
    const board = readFileSync(join(here, "invented/board.json"), "utf8"), letters = new Set([...(Object.values(WORDS).flat().join("") + Object.values(SCREEN_WORDS).flat().join("") + [...FACES, invented, sky].flatMap((f) => Object.values(f.words ?? {})).flat().join("") + board + readFileSync(join(here, "transport/invented.ts"), "utf8") + "가나다라마바사아자차카타파하한국어")].map((c) => c.codePointAt(0)!));
    for (let p = 32; p < 127; p++) letters.add(p);
    const faces = FONTS.flatMap((f) => slices(join(here, "../node_modules", f), (p) => letters.has(p))).map((s) => s.face.replace("FILE", () => `data:font/woff2;base64,${readFileSync(s.file).toString("base64")}`));
    const path = join(to, "gang-a.html");
    writeFileSync(path, shell(`<style>${faces.join("\n")}\n${css}</style>`, `<script type="text/plain" id="relief">${inline(relief)}</script>\n<script type="text/plain" id="room">${inline(room)}</script>\n<script type="module">${inline(page)}</script>`));
    return path;
  }
  mkdirSync(join(to, "fonts"), { recursive: true });
  const faces = FONTS.flatMap((f) => slices(join(here, "../node_modules", f), null)).map((s) => { writeFileSync(join(to, "fonts", basename(s.file)), readFileSync(s.file)); return s.face.replace("FILE", `fonts/${basename(s.file)}`); });
  writeFileSync(join(to, "look.css"), `${faces.join("\n")}\n${css}`); writeFileSync(join(to, "page.js"), page); writeFileSync(join(to, "relief.js"), relief); writeFileSync(join(to, "room.js"), room);
  const path = join(to, "index.html");
  const index = shell(`<link rel="stylesheet" href="look.css">`, `<script type="module" src="page.js"></script>`);
  writeFileSync(path, index);
  // What keeps these files on the device bears their digest: another page is another keeper, and that one takes all of them anew. The slices of the letters come as he meets them.
  const version = new Bun.CryptoHasher("sha256").update([index, css, page, relief, room].join("\0")).digest("hex").slice(0, 16);
  writeFileSync(join(to, "shell.js"), await bundle("shell.ts", { SHELL: JSON.stringify({ version, files: ["/", "/page.js", "/look.css", "/relief.js", "/room.js"] }) }, "iife")); // a browser runs a keeper as a plain script
  return path;
}

if (import.meta.main) {
  const to = process.argv[2];
  if (!to || to.startsWith("--")) { console.error("usage: bun screen/build.ts <directory> [--one]"); process.exit(2); }
  if (resolve(to).startsWith(resolve(here, "..") + "/")) { console.error("build outside the module: what is built is not kept here"); process.exit(2); }
  const path = await build(to, process.argv.includes("--one"));
  console.log(`${path} ${Math.round(readFileSync(path).length / 1024)} KB`);
}
