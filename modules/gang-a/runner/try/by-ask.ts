/**
 * A draft as the service makes it from the runner's answers. `gather` of the contract still takes `run` on this branch; the service's
 * branch lets it take `ask`, and when both are merged this file goes and `gather` takes its place.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { READ_FAILED, type Draft, type JobKind } from "../../contract/job/kind.ts";
import type { StoredObject } from "../../contract/store/memory.ts";
import { stripStudentMemoFromData } from "../../contract/student-memo.ts";
import type { Answers } from "../ask.ts";

export interface Asked { object: (type: string, key: string) => StoredObject | null; fn: (name: string, args: Record<string, unknown>) => unknown }
export type Made = { is: "draft"; draft: Draft<Record<string, unknown>>; facts: Record<string, unknown>; input: unknown; edits: unknown; press: ReturnType<JobKind["press"]> } | { is: "none"; name: string; code: string };

export async function draftByAsk(j: JobKind, input: unknown, edits: unknown, dir: string, ask: Answers, s: Asked): Promise<Made> {
  const i = j.input.parse(input), e = j.edits.parse(edits), facts: Record<string, unknown> = { ...(await ask.others(j.id, i)) };
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  for (const r of j.reads(i, dir, e)) {
    if (r.from === "object") { facts[r.name] = s.object(r.type, r.key); continue; }
    if (r.from === "object_of") {
      try {
        const key = r.key(facts);
        facts[r.name] = key === null ? null : s.object(r.type, key);
      } catch (err) {
        if (!r.may_fail) throw err;
        facts[r.name] = READ_FAILED;
      }
      continue;
    }
    if (r.from === "store") {
      try {
        facts[r.name] = s.fn(r.fn, typeof r.args === "function" ? r.args(facts) : r.args);
      } catch (err) {
        if (!r.may_fail) throw err;
        facts[r.name] = READ_FAILED;
      }
      continue;
    }
    if (r.from === "evidence") continue; // only the service has it, and no draft needs it (R95)
    for (const [name, text] of Object.entries((typeof r.files === "function" ? r.files(facts) : r.files) ?? {})) writeFileSync(join(dir, name), text, { mode: 0o600 });
    const c = typeof r.call === "function" ? r.call(facts) : r.call;
    if (!c) { facts[r.name] = null; continue; }
    const o = await ask.ask(c);
    if (o === null || o.is === "busy" || (o.is === "refused" && o.away)) return { is: "none", name: r.name, code: o?.code ?? "not_known_yet" };
    // The caller writes the facts to a file (days.ts), and the lasting memo of a pupil belongs in none.
    facts[r.name] = o.is === "ok" ? stripStudentMemoFromData(o.data).value : { ...(o.is === "refused" ? o.data : {}), refused: o.code };
  }
  const f = j.facts.safeParse(facts);
  if (!f.success) return { is: "none", name: f.error.issues[0]?.path.join(".") ?? "", code: "not_known_yet" };
  const draft = j.derive(i, f.data, e) as Draft<Record<string, unknown>>;
  return { is: "draft", draft, facts: f.data as Record<string, unknown>, input: i, edits: e, press: j.press(i, draft, f.data) };
}
