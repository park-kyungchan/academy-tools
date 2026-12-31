/**
 * Fills a scratch store with the invented class and a year behind it, and prints its directory for `measure.ts`.
 * The engine takes some minutes for the 12,000 actions, so it is a step of its own.
 *
 *   TMPDIR=<dir> bun service/try/load.ts [--lessons=100] [--postgres=<socket directory of a throw-away server>]
 */
import { OPENED, PUPIL_LIST, SEED_TIME } from "../../contract/invented/class.ts";
import { seed } from "../../contract/invented/play.ts";
import { V7_PATH } from "../../contract/schema/build.ts";
import { ScratchEngine } from "../../contract/schema/try/engine.ts";
import { year } from "./year.ts";

const option = (name: string): string | undefined => Bun.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const engine = new ScratchEngine(V7_PATH, option("postgres")), started = performance.now();
seed(engine);
let actions = 0;
// A store begins with every kind of effect locked (contract R17); the texts of the year need theirs open.
const opened = { request_id: OPENED.name, actions: OPENED.actions.map((a, i) => ({ ...a, request_id: String(i + 1) })) };
for (const b of [opened, ...year(PUPIL_LIST.map((p) => p.key), Number(option("lessons") ?? 100))]) {
  const a = engine.batch(b, SEED_TIME);
  if (!a.ok) throw new Error(`${b.request_id}, action ${a.item + 1} ${b.actions[a.item]?.action_type}: ${a.code} ${a.failed.join(" ")}`);
  actions += b.actions.length;
}
console.error(`${actions} actions in ${((performance.now() - started) / 1000).toFixed(0)} s`);
console.log(engine.dir);
