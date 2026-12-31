/** The real process with the false edu-ops, for process.test.ts: `main` as the unit starts it, but told where the false world lies. */
import { main } from "../main.ts";
import { readSettings } from "../settings.ts";

const end = new AbortController();
process.on("SIGTERM", () => { end.abort(); });
process.exit(await main(readSettings(process.argv[2]!), end.signal, { GANG_A_FAKE_DIR: process.argv[3]!, GANG_A_FAKE: process.argv[4] ?? "ok", SLOW: process.argv[5] ?? "" }));
