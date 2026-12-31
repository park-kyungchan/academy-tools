/**
 * Which items the LMS picked for a clinic (G14 of jobs.md) or holds on a daily test paper (R79). Kept on the paper,
 * they can be shown and marked like those that he chose himself; a daily test sitting already marked by number gets
 * its items attached afterwards. Nobody waits for it, and what he prints before stays as it is.
 */
import { storeRef } from "../contract/keys.ts";
import type { StoreAction } from "../contract/effect/store.ts";
import type { BoardRow } from "../contract/schema/functions.ts";
import { act, inBatches } from "../contract/store/books.ts";
import { CLINIC_KINDS } from "../contract/vocabulary.ts";
import { canonical, sha256 } from "../contract/effect/approval.ts";
import type { Seen } from "./answers.ts";
import type { OpAnswers } from "./jobs.ts";
import type { Store } from "./store.ts";

export interface ClinicItemsParts { store: Store; ops: OpAnswers; seen: Seen; rows: () => readonly BoardRow[]; /** So many actions of our own the store took. */ wrote: (actions: number) => void }

const refKey = (v: unknown): string => (typeof v === "object" && v !== null && "native_key" in v && typeof (v as { native_key: unknown }).native_key === "string" ? (v as { native_key: string }).native_key : "");

/** Named by what it holds: after an interruption the next pass has other batches, and the store refuses an id that it knows with other content (contract R22). */
const nameOf = (what: string, actions: readonly StoreAction[]): string => `svc-${sha256(`${what} ${canonical(actions)}`).slice(0, 40)}`;

export class ClinicItems {
  /** Papers of which there is nothing more to learn while this process lives. */
  readonly #known = new Set<string>();
  /** Daily test papers seen on the board whose items/sittings are still pending (survives a move to `marked`). */
  readonly #pendingDaily = new Set<string>();
  #reading = false; #again = false; #stopped = false;
  constructor(readonly p: ClinicItemsParts) {}
  stop(): void { this.#stopped = true; }
  async look(): Promise<void> {
    this.#again = true;
    if (this.#reading) return;
    this.#reading = true;
    try {
      while (this.#again && !this.#stopped) {
        this.#again = false;
        const rows = this.p.rows();
        const keys: { key: string; daily: boolean }[] = [];
        for (const r of rows) {
          if (r.part !== "paper" || this.#known.has(r.key)) continue;
          if ((CLINIC_KINDS as readonly string[]).includes(r.kind) && r.state === "on_lms") {
            keys.push({ key: r.key, daily: false });
          } else if (r.kind === "daily_test" && (r.state === "on_lms" || r.state === "printed")) {
            this.#pendingDaily.add(r.key);
          }
        }
        for (const k of this.#pendingDaily) if (!this.#known.has(k)) keys.push({ key: k, daily: true });
        for (const { key, daily } of keys) {
          if (this.#stopped) break;
          if (await this.#one(key, daily)) {
            this.#known.add(key);
            this.#pendingDaily.delete(key);
          }
        }
      }
    } catch (e) { console.error(`clinic items: ${e instanceof Error ? e.message : String(e)}`); } finally { this.#reading = false; }
  }
  /** False: nobody could say, so it is asked again after the next change. */
  async #one(key: string, daily: boolean): Promise<boolean> {
    const { store, ops, seen } = this.p, paper = await store.get("paper", key);
    if (!paper) return true;
    const existing = ((paper.props["items"] ?? []) as unknown[]).map(refKey).filter(Boolean);
    let list = existing;
    let sourceId = "";

    if (list.length === 0) {
      const refProp = daily ? paper.props["lms_paper_no"] : paper.props["clinic_attempt"];
      if (typeof refProp !== "string" || refProp === "") return true;
      sourceId = daily ? `paper ${refProp}` : refProp;
      // Cache first for daily tests (no `fresh: true`).
      const call = daily ? ({ op: "paper.show", input: { paper: refProp } } as const) : ({ op: "pdf.clinic_items", input: { attempt: refProp } } as const);
      const o = await ops.ask(call);
      if (o === null || o.is === "busy" || (o.is === "refused" && o.away)) return false;
      if (o.is !== "ok") return true;
      seen.hear(call, o, "");
      const rawList = daily
        ? (o.data as { examList?: { lecture_key?: string | number }[] }).examList
        : (o.data as { studentItem?: { exam_list?: { lecture_key?: string | number }[] } }).studentItem?.exam_list;
      if (!Array.isArray(rawList) || rawList.length === 0) return true;
      list = rawList.map((x) => String(x.lecture_key ?? "")).filter(Boolean);
      if (list.length === 0) return true;

      const first: StoreAction[] = [], types = new Set<string>();
      for (const item of new Set(list)) {
        if (await store.get("item", item)) continue;
        const i = seen.shown(item);
        if (!i) return true;
        if (i.type && !types.has(i.type.key) && !(await store.get("item_type", i.type.key))) {
          types.add(i.type.key);
          // Not through `act`, which leaves "" out: a type whose name nobody knows has the label "", and the store asks for a label.
          first.unshift({ action_type: "record_item_type", parameters: { this: storeRef("item_type", i.type.key), label: i.type.label } });
        }
        first.push(act("record_item", { this: storeRef("item", item), label: i.label, item_type: i.type ? storeRef("item_type", i.type.key) : undefined, difficulty: i.difficulty, written: i.written, form: i.form, outer_key: i.outer_key }));
      }
      for (const actions of [...inBatches(first), [act("fill_paper", { this: storeRef("paper", key), items: list.map((x) => storeRef("item", x)), dropped: [] })]]) {
        const a = await store.batch({ request_id: nameOf(`clinic items ${key} ${sourceId}`, actions), actions: actions.map((x, i) => ({ ...x, request_id: String(i + 1) })) });
        // Printed meanwhile (for a clinic), or filled by him: then it is as it shall be.
        if (!a.ok) return true;
        if (!a.again) this.p.wrote(actions.length);
      }
    }

    // R79: a daily test sitting that he already marked by number gets its items attached afterwards.
    if (daily && list.length > 0) {
      const student = refKey(paper.props["student"]);
      if (student) {
        const sittings = (await store.fn("sql_sittings_of_paper", { paper: key, student })) as { key: string }[];
        const fillAnswers: StoreAction[] = [];
        for (const s of sittings) {
          const answers = (await store.fn("sql_answers_of_sitting", { sitting: s.key })) as { key: string; number: number; item: string }[];
          for (const ans of answers) {
            const itemKey = list[ans.number - 1];
            if (ans.item === "" && itemKey) {
              fillAnswers.push(act("fill_answer_item", { this: storeRef("attempt_item", ans.key), item: storeRef("item", itemKey) }));
            }
          }
        }
        for (const actions of inBatches(fillAnswers)) {
          const a = await store.batch({ request_id: nameOf(`paper answer items ${key}`, actions), actions: actions.map((x, i) => ({ ...x, request_id: String(i + 1) })) });
          if (!a.ok) return true;
          if (!a.again) this.p.wrote(actions.length);
        }
      }
    }
    return true;
  }
}
