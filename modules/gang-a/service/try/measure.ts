/**
 * How fast the service answers with a year behind it: six invented pupils, two lesson parts open on three pages,
 * the store filled by `load.ts`. Every press is a real one over the socket, kept by the real engine.
 *
 *   bun service/try/measure.ts --store=<directory printed by load.ts> [--presses=40]
 */
import { mkdtempSync, rmSync } from "node:fs";
import { availableParallelism, loadavg, tmpdir } from "node:os";
import { basename, join } from "node:path";
import { PUPIL_LIST, TEACHER, TODAY } from "../../contract/invented/class.ts";
import { timeAt } from "../../contract/invented/day.ts";
import { recordKey } from "../../contract/keys.ts";
import type { Board } from "../../contract/messages/api.ts";
import { Journal } from "../../runner/journal.ts";
import { startService } from "../service.ts";
import { serviceSettings } from "../settings.ts";
import { OntStore } from "../store.ts";

const option = (name: string): string | undefined => Bun.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const store = option("store") ?? "", presses = Number(option("presses") ?? 40);
if (!basename(store).startsWith("gang-a-try-")) { console.error("--store takes the scratch directory that load.ts printed, and no other"); process.exit(2); }

const dir = mkdtempSync(join(tmpdir(), "gang-a-measure-")), run = Date.now().toString(36), LOGIN = "teacher@tailnet.invalid", ORIGIN = "https://gang-a.invalid";
const s = serviceSettings.parse({ socket: join(dir, "s"), ont: Bun.which("ont") ?? undefined, store, state: join(dir, "state"), origin: ORIGIN, logins: { [LOGIN]: TEACHER }, journal: join(dir, "journal") });
const now = (): Date => new Date(timeAt(5));
/** An LMS that never answers while we measure: the results of the class and a job are being read all the time, and no press may wait for them. */
let reading = 0;
const never = <T>(): Promise<T> => { reading++; return new Promise<T>(() => {}); };
const service = await startService(s, { store: new OntStore({ ont: s.ont, dir: store, now }), now, beatMs: 100, ops: { ask: never, others: never, results: never } });
// As the installation does it: the service begins its file of presses, then the runner says that nothing went out yet.
Journal.first(s.journal, () => now().getTime());
const ask = (path: string, body?: unknown): Promise<Response> => fetch(`http://gang-a${path}`, { unix: s.socket, method: body === undefined ? "GET" : "POST", headers: { "tailscale-user-login": LOGIN, origin: ORIGIN }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) } as RequestInit);
const line = (name: string, all: number[], limit?: number): boolean => {
  const x = all.toSorted((a, b) => a - b), at = (q: number): number => x[Math.min(x.length - 1, Math.floor(q * x.length))]!, ok = limit === undefined || at(0.95) <= limit;
  console.log(`${ok ? "   " : "NOT"} ${name.padEnd(44)} n ${String(x.length).padStart(3)}  middle ${at(0.5).toFixed(0).padStart(4)}  95 % ${at(0.95).toFixed(0).padStart(4)}  worst ${x.at(-1)!.toFixed(0).padStart(4)} ms${limit === undefined ? "" : `  (limit ${limit})`}`);
  return ok;
};
async function timed<T>(into: number[], what: () => Promise<T>): Promise<T> { const t = performance.now(), r = await what(); into.push(performance.now() - t); return r; }

for (const end = Date.now() + 20_000; ((await (await ask("/api/health")).json()) as { store: string }).store !== "here"; await Bun.sleep(50)) if (Date.now() > end) throw new Error("the service takes no presses");

const cold: number[] = [], warm: number[] = [], told: number[] = [], events: { at: number; text: string }[] = [], leave = new AbortController();
const boards = await Promise.all(([1, 2] as const).map(async (part) => (await (await timed(cold, () => ask(`/api/board?day=${TODAY}&part=${part}`))).json()) as Board));
console.log(`${store}\nboards of ${boards.map((b) => new Set(b.rows.map((r) => r.student)).size).join(" and ")} pupils, ${boards.map((b) => b.rows.length).join(" and ")} rows`);
for (const part of [1, 1, 2]) void (async () => {
  const r = await fetch(`http://gang-a/api/events?day=${TODAY}&part=${part}`, { unix: s.socket, signal: leave.signal, headers: { "tailscale-user-login": LOGIN } } as RequestInit);
  for await (const p of r.body as unknown as AsyncIterable<Uint8Array>) events.push({ at: performance.now(), text: Buffer.from(p).toString() });
})().catch(() => {});
await ask("/api/job/daily_record", { input: { student: PUPIL_LIST[0]!.key, day: TODAY }, edits: {}, size: "pc" });
await Bun.sleep(500);

// The presses of a lesson: a verdict on an item, back to open again, a note, a record. Each changes what he sees.
const kinds: Record<string, number[]> = { judge_item: [], keep_note: [], write_record: [] }, all: number[] = [], items = boards[0]!.rows.filter((r) => r.part === "item" && r.state === "open");
const reader = new OntStore({ ont: s.ont, dir: store }), last = new Map<string, { revision: string; decision?: string }>();
// An earlier run may have judged some of them; a new verdict must name that one.
for (const r of items.slice(0, presses)) { const d = (await reader.get("attempt_item", r.key))!.props["decision"] as { native_key: string } | undefined; last.set(r.key, { revision: r.revision, ...(d ? { decision: d.native_key } : {}) }); }
const records = new Map<string, string>();
for (const { key } of PUPIL_LIST) records.set(key, (await reader.get("lesson_record", recordKey(key, TODAY)))?.revision ?? "");
let open = true;
for (let i = 0; i < presses; i++) {
  const tap = `tap-${run}-${i}`, base = { tap, at: timeAt(5), device: "pc", saw: {} }, pupil = PUPIL_LIST[i % 3]!.key, item = items[i % items.length]!.key, was = last.get(item)!;
  const body = [
    { ...base, do: "judge_item", attempt_item: item, verdict: (open = !open) ? "open" : "assumed", solved_again: false, saw: { [`attempt_item:${item}`]: was.revision },
      decided: { proposal_by: "nobody", seen: [], options: ["open", "assumed"], blind: false, on_paper_first: false, expected: "looked at again", check_on: "2027-02-22", ...(was.decision ? { supersedes: was.decision, correction: "new_fact" } : {}) } },
    { ...base, do: "keep_note", student: pupil, kind: "thought", way: "typed", text: `thought ${i}` },
    { ...base, do: "write_record", student: pupil, day: TODAY, saw: { [`lesson_record:${recordKey(pupil, TODAY)}`]: records.get(pupil)! }, text: { progress: `Prime factors, step ${i}`, homework: "", lesson_memo: "" } },
  ][i % 3]!;
  const one: number[] = [], begun = performance.now(), a = (await (await timed(one, () => ask("/api/press", body))).json()) as { is: string; revisions?: Record<string, string> };
  if (a.is !== "kept") throw new Error(JSON.stringify(a));
  if (body.do === "judge_item") last.set(item, { revision: a.revisions![`attempt_item:${item}`]!, decision: `d-${tap}` });
  if (body.do === "write_record") records.set(pupil, a.revisions![`lesson_record:${recordKey(pupil, TODAY)}`]!);
  kinds[body.do]!.push(one[0]!); all.push(one[0]!);
  // The other page: when does it see it? A key that this press alone changes stands in the event.
  const mark = body.do === "judge_item" ? a.revisions![`attempt_item:${item}`]! : body.do === "keep_note" ? `n-${tap}` : a.revisions![`lesson_record:${recordKey(pupil, TODAY)}`]!;
  for (let seen; !seen; await Bun.sleep(2)) { seen = events.find((e) => e.at > begun && e.text.includes(mark)); if (seen) told.push(seen.at - begun); if (performance.now() - begun > 5000) throw new Error(`no page was told of ${mark}`); }
  await timed(warm, async () => (await ask(`/api/board?day=${TODAY}&part=1`)).text());
}
const quick = line("a press, all kinds", all, 150);
for (const [k, v] of Object.entries(kinds)) line(`  ${k}`, v);
console.log(`    over the limit: ${all.flatMap((x, i) => (x > 150 ? [`press ${i + 1} ${x.toFixed(0)}`] : [])).join(", ") || "none"}`);
line("the other page sees it (from the press)", told); const first = line("the first board after a start", cold, 1000), ok = line("the board from memory", warm, 150) && quick && first;
console.log(`readings that were on their way all the time: ${reading}`);
if (reading === 0) throw new Error("nothing was being read");
// The engine alone: what one call costs on this host in this minute, to read the lines above by.
const alone: number[] = [];
for (let i = 0; i < 15; i++) await timed(alone, () => reader.get("student", PUPIL_LIST[0]!.key));
line("one bare call of the engine, for comparison", alone);
console.log(`load of the host ${loadavg().map((x) => x.toFixed(1)).join(" ")} on ${availableParallelism()} processors`);
leave.abort();
await service.stop();
rmSync(dir, { recursive: true, force: true });
process.exit(ok ? 0 : 1);
