/**
 * The rules that propose, as the store has them (contract R47): each is registered before the first press can name it, and one that fails
 * is stopped at once. Then it proposes nothing until he starts it again.
 */
import { sha256 } from "../contract/effect/approval.ts";
import { canonical } from "../contract/canonical.ts";
import type { StoreAction } from "../contract/effect/store.ts";
import { storeRef } from "../contract/keys.ts";
import type { Board } from "../contract/messages/api.ts";
import type { Press } from "../contract/messages/press.ts";
import { ruleName, rulesToRegister, stopFailing } from "../contract/rules.ts";
import type { Store } from "./store.ts";

export interface RuleRow { key: string; revision: string; version: string; state: string; fault: string; changed_at: string }

export class Rules {
  rows: readonly RuleRow[] = [];
  /** `wrote`: how many actions of our own the store took. `uncounted`: rules that emit lists without stopping. */
  constructor(private readonly store: Store, private readonly wrote: (actions: number) => void, private readonly uncounted?: ReadonlySet<string>) {}
  get stopped(): Board["rules_stopped"] { return this.rows.filter((r) => r.state === "stopped" && !this.uncounted?.has(r.key)).map((r) => ({ rule: r.key, revision: r.revision, version: r.version, fault: r.fault as Board["rules_stopped"][number]["fault"], at: r.changed_at })); }
  async read(): Promise<void> { this.rows = (await this.store.fn("sql_rules", {})) as RuleRow[]; }

  /** Before the first press is taken. A fault that came to light just before the last process ended is found here. */
  async begin(): Promise<void> {
    await this.read();
    if (await this.#keep(rulesToRegister((name) => this.rows.find((r) => r.key === name) ?? null))) await this.read();
    for (const r of this.rows) await this.#judge(r.key);
  }
  /** After each decision, check and outcome that was kept. True when a rule was stopped or renewed. */
  async after(p: Press): Promise<boolean> {
    if (p.do === "adopt_standard" && p.settles !== undefined) { await this.read(); return true; }
    const rule = p.do === "record_outcome" ? await this.#behind(p.decision) : "decided" in p ? p.decided.rule : "rule" in p ? p.rule : undefined;
    return rule === undefined || p.do === "start_rule" ? false : await this.#judge(ruleName(rule));
  }
  async #behind(decision: string): Promise<string | undefined> { return ((await this.store.get("lesson_decision", decision))?.props["rule"] as { native_key?: string } | undefined)?.native_key; }
  async #judge(name: string): Promise<boolean> {
    if (this.uncounted?.has(name)) return false;
    if (this.rows.find((r) => r.key === name)?.state === "stopped") return false;
    const stop = stopFailing(name, Number(await this.store.fn("sql_rule_failing", { rule: storeRef("proposing_rule", name) })));
    if (!stop || !(await this.#keep([stop]))) return false;
    await this.read();
    return true;
  }
  /** Named by what it answers to: sent twice it is one, and a rule that fails again after he started it is another. */
  async #keep(actions: StoreAction[]): Promise<boolean> {
    if (actions.length === 0) return false;
    const request_id = `svc-${sha256(canonical([actions, this.rows.map((r) => [r.key, r.revision])])).slice(0, 40)}`;
    const a = await this.store.batch({ request_id, actions: actions.map((x, i) => ({ ...x, request_id: String(i + 1) })) });
    if (!a.ok) { console.error(`rules: ${a.failed[0] ?? a.code}`); return false; }
    if (!a.again) this.wrote(actions.length);
    return true;
  }
}
