/** A draft as the service must be able to make it a second time, when his press arrives (store/from-press.ts, `draft`). */
import type { z } from "zod";
import { canonical } from "../canonical.ts";
import { approvalDigest } from "../effect/approval.ts";
import { BOUNDS, type bytes } from "../messages/api.ts";
import type { Drawn } from "../messages/context.ts";
import { storeRef } from "../keys.ts";
import type { Draft, JobKind } from "./kind.ts";

export type Bytes = z.infer<typeof bytes>;
const size = (v: unknown): number => new TextEncoder().encode(typeof v === "string" ? v : JSON.stringify(v)).length;
/** The longest revision of the store, and what an approval holds beside its lists: digests, options, reason, names, and the action that settles the text. */
const REVISION = "0".repeat(64), REST = 3000;
/**
 * How many bytes this draft would need (R54). The request is counted from above: every revision at its longest, and 4,000 for what
 * stands before him. So a draft that is let through never meets the bound of the engine. `writing`: the fields of a week he is writing.
 */
export function bytesOf(d: Draft<unknown>, sees: readonly string[], writing?: unknown): Bytes {
  const split = (id: string): [string, string] => [id.slice(0, id.indexOf(":")), id.slice(id.indexOf(":") + 1)];
  const refs = (type: string, keys: readonly string[]) => keys.map((k) => storeRef(type, k)), told = d.decisions.map((x) => x.key), content = canonical(d.content);
  // The content is text inside the request, so each of its quotes costs one byte more there.
  const request = { content, decisions: refs("lesson_decision", told), sittings: refs("sitting", d.sittings), uses: [...sees.map(split), ...told.map((k) => ["lesson_decision", k]), ...d.sittings.map((k) => ["sitting", k])].map(([type, key]) => ({ type, key, revision: REVISION })), expected: sees.map((id) => ({ id: storeRef(...split(id)), revision: REVISION })), of: [d.subject, d.student, d.thing, d.day, d.recipient] };
  return { content: size(content), ...(writing === undefined ? {} : { week: size(canonical(writing)) }), request: size(request) + REST + BOUNDS.seen };
}
export const tooLong = (b: Bytes): boolean => b.content > BOUNDS.content || (b.week ?? 0) > BOUNDS.week || b.request > BOUNDS.request;
/** The bound that is reached first, for the one meter of the view. */
export const fullest = (b: Bytes): { n: number; of: number } =>
  [{ n: b.content, of: BOUNDS.content }, { n: b.week ?? 0, of: BOUNDS.week }, { n: b.request, of: BOUNDS.request }].reduce((a, x) => (x.n / x.of > a.n / a.of ? x : a));

/** Whether this press puts the content itself into the store: `approve_text` and `request_effect` name whom it goes to, a choice does not. */
export const goesOut = (p: object): boolean => "kind" in p && "recipient" in p;

/**
 * The draft of a job with the stop that all jobs share. Whoever shows or presses a draft takes it from here and not from `derive`: the
 * view then switches the button off by the same stop with which the service refuses. The bound is that of a text or an order that goes into
 * the store whole; a choice carries a few keys, however much he was shown to choose from (`store/from-press.ts` refuses by the same line).
 */
export function draftOf(j: JobKind, input: unknown, facts: unknown, edits: unknown): Draft<unknown> {
  const d = j.derive(input, facts, edits) as Draft<unknown>;
  const p = j.press(input, d as Draft<never>, facts);
  return goesOut(p) && tooLong(bytesOf(d, p.sees)) ? { ...d, stops: [...d.stops, "content_too_long"] } : d;
}

/** All three fit their schemas already. `at` is the size he was shown: a phone has more pages for the same blocks. */
export function drawn(j: JobKind, input: unknown, facts: unknown, edits: unknown, at: "pc" | "phone" = "pc"): Drawn {
  const d = draftOf(j, input, facts, edits), p = j.press(input, d as Draft<never>, facts);
  const digest = "recipient" in p && "kind" in p ? approvalDigest({ kind: p.kind, subject: d.subject, thing: p.do === "approve_text" ? "" : d.thing, day: d.day, recipient: d.recipient, content: d.content }) : "";
  return { digest, stops: d.stops, decisions: d.decisions.filter((x) => x.told).map((x) => x.key), sittings: d.sittings, job: j.id, pages: j.view(d as Draft<never>, at).pages.length };
}
