/**
 * Service and runner for `screen/proof/life.mjs`: `bun host.ts <origin> <built page>`. It answers each line of its input, `[command, ...]`,
 * with one line, and ends everything when its input ends.
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { emptyWorld, type World } from "../../../contract/fake/edu-ops.ts";
import { PUPIL_LIST, TODAY } from "../../../contract/invented/class.ts";
import { recordKey } from "../../../contract/keys.ts";
import { ends, Host } from "../../../runner/tests/host.ts";
import { formatPlain, readLoop } from "../../../service/try/loop-reading.ts";

const [origin, page] = process.argv.slice(2);
if (!origin || !page) { console.error("bun host.ts <origin> <built page>"); process.exit(2); }
const h = new Host(origin, { page }), file = join(h.world, "world.json"), at = (student: string): string => `${PUPIL_LIST.find((p) => p.key === student)!.lms}|${TODAY}`;
const world = (change: (w: World) => void): void => { const w = existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as World) : emptyWorld(); change(w); writeFileSync(file, JSON.stringify(w)); };
world(() => {});
let n = 0;
const does: Record<string, (...a: string[]) => unknown> = {
  /** His words of the day, kept by the store as the page of the record would. */
  text: async (student, progress) => {
    const id = `lesson_record:${recordKey(student!, TODAY)}`, saw = { [id]: h.engine.get("lesson_record", recordKey(student!, TODAY))?.revision ?? "" };
    return (await h.press({ do: "write_record", tap: `tap-life-text-${++n}`, student, day: TODAY, text: { progress, homework: "- step 1", lesson_memo: "Clear sky", attendance: "Y" }, saw })).is;
  },
  /** The LMS has no row of this day for him, an empty one, or one that somebody else wrote into. The runner begins anew, so it looks at once. */
  row: async (student, is, text) => {
    await h.kill(h.runner);
    world((w) => { w.no_row = w.no_row.filter((x) => x !== at(student!)); delete w.rows[at(student!)]; if (is === "none") w.no_row.push(at(student!)); if (is === "written") w.rows[at(student!)] = { progress: text }; });
    h.run();
  },
  slow: (what, s) => { if (Number(s) > 0) h.slow(what!, Number(s)); else h.fast(what!); },
  reached: (what) => h.reached(what!),
  kill: (who) => h.kill(who === "runner" ? h.runner : h.service),
  serve: () => h.serve(), run: () => h.run(),
  /** So many days later: service and runner begin that day anew (clock.ts). */
  days: async (n) => { const clock = process.env["GANG_A_CLOCK"]!; await h.kill(h.runner); await h.kill(h.service); writeFileSync(clock, String(Number(readFileSync(clock, "utf8")) + Number(n) * 86_400)); await h.serve(); h.run(); },
  /** What outlives every page and process: the open effects of a pupil in the store, and what went out so far. */
  stands: (student) => ({ open: (h.engine.fn("sql_effects_open", {}) as { key: string }[]).map((r) => h.engine.get("effect", r.key)!.props).filter((p) => p["subject"] === student).map((p) => String(p["state"])), applied: h.calls("dailyrecord apply"), done: h.done() }),
  /** The weekly reading of the loop over the store of this evening. */
  loop: (from, until) => {
    const store = readdirSync(h.engine.dir, { recursive: true }).map(String).find((f) => /academy_memory[^/]*\.(sqlite3?|db)$/.test(f)); if (!store) throw new Error(`no store file: ${readdirSync(h.engine.dir).join(" ")}`);
    try { return formatPlain(readLoop({ store: join(h.engine.dir, store), from: from!, until: until!, seed: 0, by_hand: true })); } catch (e) { return `the reading failed: ${e instanceof Error ? String(e.stack).slice(0, 900) : String(e)}`; }
  },
  decisions: () => (h.engine.fn("sql_week", { from_on: "2020-01-01", until_on: "2999-01-01" }) as unknown[]).length,
};
await h.install();
console.log(JSON.stringify({ socket: h.at("s") }));
for await (const line of createInterface({ input: process.stdin })) {
  const [what, ...a] = JSON.parse(line) as string[];
  try { console.log(JSON.stringify({ ok: (await does[what!]!(...a)) ?? null })); } catch (e) { console.log(JSON.stringify({ no: String(e).slice(0, 300) })); }
}
ends();
process.exit(0);
