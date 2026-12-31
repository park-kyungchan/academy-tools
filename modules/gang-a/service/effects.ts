/** What he pressed for and is not finished: one line for each open effect, and a last one when it ends. */
import { canonical } from "../contract/canonical.ts";
import { EFFECT_RULES } from "../contract/effect/rules.ts";
import { cancelSecondsLeft, isOpen, needsHisWord, type Effect } from "../contract/effect/states.ts";
import { effectFromStore } from "../contract/effect/store.ts";
import type { EffectLine } from "../contract/messages/api.ts";
import type { EffectKind } from "../contract/vocabulary.ts";
import type { Events } from "./events.ts";
import type { Store } from "./store.ts";

type EarlierEntry = NonNullable<EffectLine["earlier"]>[number];
interface Known { revision: string; effect: Effect; content: string; told: string; earlier?: EarlierEntry[] }

/** The printer of a print as he knows it: one that was found is named by its id, and its name stands in what he approved. */
function printerOf(recipient: string, content: string): string {
  if (!recipient.startsWith("printer:")) return "";
  let name: unknown;
  try { name = (JSON.parse(content) as { printer?: unknown } | null)?.printer; } catch { /* then by what the recipient says */ }
  return typeof name === "string" ? name : recipient.slice("printer:".length);
}

/** `<print>: <sheets> <effect>`, one a line, as the runner keeps what `edu-ops` named (carry-out.ts); the effect is ours, where its journal knew the batch. */
const linesIn = (there: string): { entry: EarlierEntry; effect: string }[] =>
  there.split("\n").flatMap((l) => { const m = /^(.+): ([0-9]+)(?: (\S+))?$/.exec(l); return m ? [{ entry: { print: m[1]!, sheets: Number(m[2]) }, effect: m[3] ?? m[1]! }] : []; });
const earlierIn = (there: string): EarlierEntry[] => linesIn(there).map((x) => x.entry);

async function resolveEarlier(store: Store, there: string): Promise<EarlierEntry[]> {
  return Promise.all(linesIn(there).map(async ({ entry: ep, effect }): Promise<EarlierEntry> => {
    const eo = await store.get("effect", effect);
    if (!eo) return ep;
    const eff = effectFromStore(effect, eo.props);
    const content = String(eo.props["content"] ?? "");
    const printer = printerOf(eff.recipient, content);
    const when = String(eo.props["sending_at"] ?? eo.props["settled_at"] ?? eo.props["requested_at"] ?? eff.day ?? "");
    const paperKeys = eff.papers.length ? eff.papers : eff.paper ? [eff.paper] : [];
    const titles = (await Promise.all(paperKeys.map(async (pk) => String((await store.get("paper", pk))?.props["title"] ?? "")))).filter(Boolean);
    const what = titles.join(", ") || eff.thing;
    return {
      ...ep,
      ...(what ? { what } : {}),
      ...(when ? { when } : {}),
      ...(printer ? { printer } : {}),
    };
  }));
}

export function lineOfEffect(e: Effect, content: string, ahead: number, now: number, earlier?: EarlierEntry[]): EffectLine {
  const kind = e.kind as EffectKind, rule = EFFECT_RULES[kind];
  // A held one is asked about too, after a restore, whatever state it stood in.
  // Sheets too are asked for only when the runner said so: until then the printer may go on (contract R51).
  const ask = needsHisWord(e, rule, now) ? "still_yes" : e.askHim ? (rule.sheets ? "sheets" : "happened") : "nothing";
  return {
    effect: e.id, kind, job: e.job as EffectLine["job"], subject: e.subject, thing: e.thing, day: e.day, state: e.state, code: e.reason, cancel_s: cancelSecondsLeft(e, rule, now), ahead, ask, sheets_total: e.sheetsTotal, stop_printer_first: ask === "sheets" && e.askWhy !== "how_many_sheets", printer: printerOf(e.recipient, content),
    // Both texts, when it stopped because the other side was not what he saw: the runner has read the other one.
    ...(e.state === "refused" ? (e.reason === "print_earlier_unclear" ? { earlier: earlier ?? earlierIn(e.there) } : { his: content, ...(e.there ? { there: e.there } : {}) }) : {}),
    ...(e.reason === "sheets_missing" && e.sheetsOut !== null ? { sheets_out: e.sheetsOut } : {}),
  };
}

export class Effects {
  readonly #known = new Map<string, Known>();
  /** The lines that stand at no pupil: of the class, and of himself. */
  common: EffectLine[] = [];
  constructor(readonly store: Store, readonly events: Events, readonly now: () => Date, readonly ended: (e: Effect) => void = () => {}, readonly commonChanged: () => void = () => {}) {}
  get open(): number { return this.#known.size; }

  async refresh(): Promise<void> {
    const open = (await this.store.fn("sql_effects_open", {})) as { key: string; revision: string }[];
    const still = new Set(open.map((e) => e.key));
    const changed = [...open.filter((e) => this.#known.get(e.key)?.revision !== e.revision).map((e) => e.key), ...[...this.#known.keys()].filter((k) => !still.has(k))];
    await Promise.all(changed.map(async (key) => {
      const o = await this.store.get("effect", key);
      if (o) {
        const effect = effectFromStore(key, o.props);
        const earlier = effect.state === "refused" && effect.reason === "print_earlier_unclear" ? await resolveEarlier(this.store, effect.there) : undefined;
        this.#known.set(key, { revision: o.revision, effect, content: String(o.props["content"] ?? ""), told: this.#known.get(key)?.told ?? "", ...(earlier ? { earlier } : {}) });
      } else this.#known.delete(key);
    }));
    this.tick();
  }
  /** Time alone changes a line too: after ten minutes in the queue it asks again. */
  tick(): void {
    for (const [k, line] of this.#lines()) {
      const known = this.#known.get(k)!, told = canonical({ ...line, cancel_s: line.cancel_s > 0 ? 1 : 0 });
      if (told !== known.told) { known.told = told; this.events.tell({ is: "effect", line }); }
      if (!isOpen(line.state)) { this.#known.delete(k); this.ended(known.effect); }
    }
    const common = this.lines().filter((l) => /^(class|teacher):/.test(l.subject)), still = (l: EffectLine[]): string => canonical(l.map((x) => ({ ...x, cancel_s: x.cancel_s > 0 ? 1 : 0 }))), changed = still(common) !== still(this.common);
    this.common = common;
    if (changed) this.commonChanged();
  }
  lines(): EffectLine[] { return this.#lines().map(([, l]) => l); }

  #lines(): [string, EffectLine][] {
    const now = this.now().getTime(), queue = [...this.#known.values()].filter((k) => k.effect.state === "queued" || k.effect.state === "sending").sort((a, b) => a.effect.yesAt - b.effect.yesAt || (a.effect.id < b.effect.id ? -1 : 1)).map((k) => k.effect.id);
    return [...this.#known].map(([k, x]) => [k, lineOfEffect(x.effect, x.content, x.effect.state === "queued" ? Math.max(0, queue.indexOf(k)) : 0, now, x.earlier)]);
  }
}
