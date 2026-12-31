/**
 * What a test of a house needs where the engine (`ont`) is not installed, as on GitHub: every refusal comes before the engine is asked for
 * anything, and the false edu-ops of a copy house is laid down before the last gate. So those tests run everywhere; the ones that
 * keep or read rows say `test.skipIf(!engineIsHere())`.
 */
import { expect } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { engineIsHere } from "../../contract/schema/try/engine.ts";
import { startHouse, type HouseOptions } from "../house.ts";

export { engineIsHere };

/** Goes into the `guards` of a house that is refused: where no engine is installed, a program stands for it that is never asked. */
export const SOME_ONT: { ont?: string } = engineIsHere() ? {} : { ont: "/bin/false" };

/** A store of which only the version can be read: enough for a house that is refused. */
export function bareV7Store(storeDir: string): void {
  mkdirSync(storeDir, { recursive: true, mode: 0o700 });
  writeFileSync(join(storeDir, "roles.json"), JSON.stringify({ principals: { [`uid:${process.getuid?.() ?? 0}`]: ["academy", "academy_runner", "academy_card"] } }), { mode: 0o600 });
  const db = new Database(join(storeDir, "academy_memory.sqlite"), { create: true });
  try { db.run("CREATE TABLE schema_installs (version INTEGER)"); db.run("INSERT INTO schema_installs VALUES (7)"); } finally { db.close(); }
}

export const codeOf = async (act: () => Promise<{ stop(): Promise<unknown> }>): Promise<string> => {
  try { await (await act()).stop(); return "started"; } catch (e) { return (e as { code?: string }).code ?? String(e); }
};

/** The false edu-ops of a copy house without its processes: the house is refused at its last gate, the network, and has started nothing. */
export async function copyOpsOnly(o: HouseOptions): Promise<{ edu_ops: string; callLog: string; missedFile: string }> {
  const refused = await codeOf(() => startHouse({ ...o, guards: { ...o.guards, ...SOME_ONT, interfaces: { lo: [], eth0: [] } } }));
  expect(refused).toBe("network_not_isolated");
  return { edu_ops: join(o.out, "bin", "edu-ops"), callLog: join(o.out, "fake", "calls.jsonl"), missedFile: join(o.out, "missed.jsonl") };
}
