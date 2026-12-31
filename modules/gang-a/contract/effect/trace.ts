/**
 * What a call gives back and what is kept of it. Without a trace nothing is confirmed: a paper without its number
 * cannot be printed, and a second press would make a second paper. The trace and everything that follows from it go
 * into the store in one batch with `confirm_effect`, so a crash leaves either all of it or an effect that is still
 * `sending`, whose look finds the same trace again (specs/gang-a/contract.md, R35).
 */
import { z } from "zod";
import { firstNumbers, paperOf } from "../job/print-item.ts";
import { recordKey } from "../keys.ts";
import type { EffectKind } from "../vocabulary.ts";
import type { StoredObject } from "../store/memory.ts";
import type { Effect, Trace } from "./states.ts";
import type { StoreAction } from "./store.ts";

const digits = z.string().regex(/^[0-9]{1,32}$/), id = z.string().min(1).max(100);
export const TRACES = {
  daily_record: z.strictObject({ fields: z.array(z.string()).min(1).max(6) }),
  /** The attempt of edu-ops; `pdf.clinic` takes it. */
  clinic: z.strictObject({ attempt: id }),
  print: z.strictObject({ batch: z.string().regex(/^[0-9a-f]{64}$/) }),
  study_report: z.strictObject({ report: digits }),
  /** The page of the report says that a message went out, not which; so the numbers may be missing. */
  alimtalk: z.strictObject({ report: digits, messages: z.array(digits).max(5) }),
  exam_paper: z.union([z.strictObject({ paper: digits }), z.strictObject({ pool: digits })]),
  exam_assign: z.strictObject({ paper: digits }),
  cism: z.strictObject({ fields: z.number().int().min(1).max(80) }),
  drive: z.strictObject({ file: id }),
} as const satisfies Record<EffectKind, z.ZodType>;

export const traceFits = (kind: string, trace: unknown): boolean => Object.hasOwn(TRACES, kind) && TRACES[kind as EffectKind].safeParse(trace).success;

type Find = (type: string, key: string) => StoredObject | null;
type Ref = (type: string, key: string) => unknown;
const cut = (s: string, n: number): string => [...s].slice(0, n).join("");

/** For one paper: `state` only when it goes on, so a printed or marked paper keeps where it is and still gets its number. */
function paperGoes(key: string, to: "on_lms" | "printed" | null, from: readonly string[], more: Record<string, unknown>, find: Find, ref: Ref): StoreAction[] {
  const state = String(find("paper", key)?.props["state"] ?? "");
  const moves = to !== null && from.includes(state) ? { state: to } : {};
  return state === "" || Object.keys({ ...moves, ...more }).length === 0 ? [] : [{ action_type: "move_paper", parameters: { this: ref("paper", key), ...moves, ...more } }];
}
/** The first number of each paper on its sheet, for those that have none yet: once printed or uploaded, a number never changes. */
function firstNos(papers: readonly string[], find: Find): Map<string, number> {
  const all = papers.flatMap((k) => { const o = find("paper", k); return o ? [paperOf(o)] : []; }), no = firstNumbers(all);
  return new Map(all.flatMap((p, i) => (p.firstNo === null ? [[p.key, no[i]!] as const] : [])));
}
/** The notices for the parent that this record told (R62): only those it names, never one found by its text. */
const told = (e: Effect, now: string, find: Find, ref: Ref): StoreAction[] => Object.keys(e.revisions).filter((id) => id.startsWith("reminder:")).map((id) => id.slice("reminder:".length)).filter((key) => {
  const r = find("reminder", key)?.props;
  return r?.["status"] === "open" && r["kind"] === "parent_notice" && (r["student"] as { native_key?: string } | undefined)?.native_key === e.subject;
}).map((key) => ({ action_type: "tell_notice", parameters: { this: ref("reminder", key), effect: ref("effect", e.id), updated_at: now } }));

const REPORT_OF = "report:";
/** Behind it the report is neither printed nor handed in yet. */
const REPORT_BEFORE = ["draft", "held_back", "on_drive"];
/**
 * The other objects that a confirmed effect changes. `trace` is null when he said himself that it happened; then `his` is the number
 * he saw on the LMS, or "". `find` keeps a later state: a text he writes on is not settled, a marked paper does not go back.
 */
export function follows(e: Effect, trace: Trace | null, sheetsOut: number | null, now: string, find: Find, ref: Ref, his = ""): StoreAction[] {
  const state = (type: string, key: string): unknown => find(type, key)?.props["state"];
  const made = (more: Record<string, unknown>): StoreAction[] => (e.paper ? paperGoes(e.paper, "on_lms", ["chosen"], more, find, ref) : []);
  switch (e.kind as EffectKind) {
    case "daily_record": {
      const key = recordKey(e.subject, e.day);
      return [...(state("lesson_record", key) === "approved" ? [{ action_type: "settle_record", parameters: { this: ref("lesson_record", key), state: "on_lms" } }] : []), ...told(e, now, find, ref)];
    }
    case "cism": {
      const key = `${e.subject.replace(/^teacher:/, "")}|${e.day}`;
      return state("cism_week", key) === "approved" ? [{ action_type: "settle_cism_week", parameters: { this: ref("cism_week", key), state: "on_lms" } }] : [];
    }
    // Three numbers, three properties: the attempt prints a clinic, the number of a paper prints and assigns, that of a pool neither.
    case "clinic": return made({ ...(trace ? { clinic_attempt: String(trace["attempt"]) } : {}), ...(his ? { lms_paper_no: his } : {}) });
    case "exam_paper": {
      const pool = trace ? "pool" in trace : asPool(e, find), number = trace ? String(trace["pool"] ?? trace["paper"]) : his;
      return made(number ? { [pool ? "lms_pool_no" : "lms_paper_no"]: number } : {});
    }
    case "print": {
      const out = sheetsOut ?? e.sheetsTotal, whole = out === e.sheetsTotal, no = firstNos(e.papers, find);
      const title = e.papers.map((k) => String(find("paper", k)?.props["title"] ?? "")).filter(Boolean).join(", ") || e.thing, report = e.thing.startsWith(REPORT_OF) ? e.thing.slice(REPORT_OF.length) : "";
      return [
        { action_type: "record_print", parameters: { this: ref("print", e.id), effect: ref("effect", e.id), papers: e.papers.map((k) => ref("paper", k)), title: cut(title, 90), printer: e.recipient.replace(/^printer:/, ""), sheets_total: e.sheetsTotal, sheets_out: out, printed_at: now } },
        // Three sheets of five are a print, but the papers are not in his hand yet, and nothing was fixed about their numbers.
        ...(whole ? e.papers.flatMap((k) => paperGoes(k, "printed", ["chosen", "on_lms"], no.has(k) ? { first_no: no.get(k) } : {}, find, ref)) : []),
        ...(whole && REPORT_BEFORE.includes(String(state("book_report", report))) ? [{ action_type: "move_book_report", parameters: { this: ref("book_report", report), state: "printed" } }] : []),
      ];
    }
    case "drive": {
      const file = trace ? { drive_file: String(trace["file"]) } : {}, no = firstNos(e.papers, find), was = String(state("book_report", e.thing));
      return [
        ...e.papers.flatMap((k) => paperGoes(k, null, [], { ...file, ...(no.has(k) ? { first_no: no.get(k) } : {}) }, find, ref)),
        // Printed or handed in already: it keeps that and gets only its file.
        ...(REPORT_BEFORE.includes(was) ? [{ action_type: "move_book_report", parameters: { this: ref("book_report", e.thing), state: "on_drive", ...file } }]
          : was === "printed" && trace ? [{ action_type: "move_book_report", parameters: { this: ref("book_report", e.thing), state: was, ...file } }] : []),
      ];
    }
    case "study_report": case "alimtalk": case "exam_assign": return [];
  }
}
/**
 * What an approval that came to nothing leaves behind: the text he writes is a draft again, or it would say "approved" while nothing is on
 * its way. A text he has changed since is a draft already, and one that is on the LMS stays.
 */
export function fallsBack(e: Effect, find: Find, ref: Ref): StoreAction[] {
  const [type, key, action_type] = e.kind === "daily_record" ? ["lesson_record", recordKey(e.subject, e.day), "settle_record"] : e.kind === "cism" ? ["cism_week", `${e.subject.replace(/^teacher:/, "")}|${e.day}`, "settle_cism_week"] : ["", "", ""];
  return type && find(type, key)?.props["state"] === "approved" ? [{ action_type, parameters: { this: ref(type, key), state: "draft" } }] : [];
}
/** Did he approve a pool? It stands in what he approved, not on the paper. */
function asPool(e: Effect, find: Find): boolean {
  try { return (JSON.parse(String(find("effect", e.id)?.props["content"])) as { as?: unknown }).as === "pool"; } catch { return false; }
}
