/**
 * Refuses a call to the device outside `contract/device/`. It reads the source as text, so it finds a name,
 * not a meaning: a call hidden behind a computed name passes. It is there for the honest mistake.
 *
 *   bun contract/device/check.ts     prints file:line and the word, exit 1 when there is one
 */
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

const DEVICE_WORDS: readonly RegExp[] = [
  /\bnavigator\b/, /\bmediaDevices\b/, /\bgetUserMedia\b/, /\bMediaRecorder\b/, /\b(?:webkit)?SpeechRecognition\b/, /\bNotification\b/, /\bshowNotification\b/, /\bserviceWorker\b/, /\bwakeLock\b/, /\bdevicePosture\b/, /\bclipboard\b/, /\bexecCommand\b/,
  /\bindexedDB\b/, /\blocalStorage\b/, /\bsessionStorage\b/, /\binner(?:Width|Height)\b/, /\bvisualViewport\b/, /\bmatchMedia\b/, /\bwindow\.screen\b/, /\bvibrate\s*\(/, /\bgeolocation\b/, /\bonLine\b/,
  /\btype\s*=\s*["']?file\b/, /\bcapture\s*=\s*["']/, /\buserAgent(?:Data)?\b/,
];
/** Comments may speak of the device. Line numbers stay as they are. */
const withoutComments = (s: string): string => s.replace(/\/\*[\s\S]*?\*\/|<!--[\s\S]*?-->/g, (c) => c.replace(/[^\n]/g, " ")).replace(/(^|[^:"'`\\])\/\/[^\n]*/g, "$1");

export interface Found { file: string; line: number; word: string }
export function deviceCallsIn(file: string, source: string): Found[] {
  return withoutComments(source).split("\n").flatMap((l, i) => DEVICE_WORDS.flatMap((w) => { const m = w.exec(l); return m ? [{ file, line: i + 1, word: m[0] }] : []; }));
}

export function deviceCallsBelow(root: string): Found[] {
  const own = join(root, "contract", "device");
  const walk = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    if (e.name === "node_modules" || e.name === "dist" || p === own) return [];
    return e.isDirectory() ? walk(p) : /\.(?:[cm]?[jt]sx?|html)$/.test(e.name) ? [p] : [];
  });
  return walk(root).flatMap((p) => deviceCallsIn(relative(root, p), readFileSync(p, "utf8")));
}

if (import.meta.main) {
  const found = deviceCallsBelow(join(import.meta.dir, "..", ".."));
  for (const f of found) console.error(`${f.file}:${f.line} ${f.word}: only contract/device/ may touch the device`);
  process.exit(found.length ? 1 : 0);
}
