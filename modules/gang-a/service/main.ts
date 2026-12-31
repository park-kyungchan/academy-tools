/** The process: `bun service/main.ts <settings file>`. It ends with 0 when it was asked to, and leaves no tap behind. */
import { runnerAnswers } from "../runner/ask.ts";
import { readSettings } from "./settings.ts";
import { startService } from "./service.ts";

const file = Bun.argv[2] ?? process.env["GANG_A_SETTINGS"];
if (!file) { console.error("usage: bun service/main.ts <settings file>"); process.exit(2); }
try {
  const s = readSettings(file), service = await startService(s, s.runner === undefined ? {} : { ops: runnerAnswers(s.runner) });
  let asked = false;
  for (const signal of ["SIGTERM", "SIGINT"] as const) process.on(signal, () => { if (!asked) { asked = true; void service.stop().then(() => process.exit(0)); } });
  console.log("gang-a: ready");
} catch (e) {
  console.error(`gang-a: ${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
}
