/**
 * The search for items that clinic and exam share; no kind may import another, so its reads stand here. It answers from the cache alone:
 * what is missing is named, and only his press fetches it (specs/gang-a/jobs.md, R33 and R34).
 */
import { z } from "zod";
import type { Call, Read } from "./kind.ts";

const keys = z.array(z.string().regex(/^[0-9]{1,32}$/)).min(1).max(32);
/** By unit, by types, or by items it should be like (his wrong ones, which are then left out themselves). */
export const wanted = z.discriminatedUnion("by", [
  z.object({ by: z.literal("unit"), unit: z.string().regex(/^[0-9]{1,32}$/) }),
  z.object({ by: z.literal("types"), types: keys }),
  z.object({ by: z.literal("like"), items: keys }),
]);
export type Wanted = z.infer<typeof wanted>;
export const search = z.object({
  want: wanted,
  /** The number of the pupil on the LMS: what he has met is left out and listed. Absent for an exam of a grade. */
  lms: z.string().regex(/^[0-9]{1,32}$/).optional(),
  difficulty: z.array(z.number().int().min(1).max(4)).min(1).max(4).optional(), form: z.enum(["obj", "sbj", "des"]).optional(), words: z.string().min(1).max(100).optional(), count: z.number().int().min(1).max(50).optional(),
});
export type Search = z.infer<typeof search>;
/** One press fetches so many items of the missing types. */
export const FETCH = 50;

function inputOf(s: Search): Record<string, unknown> {
  const { want, lms, ...more } = s;
  return { ...(want.by === "unit" ? { unit: want.unit } : want.by === "types" ? { types: want.types } : { like: want.items }), ...(lms ? { student: lms } : {}), ...Object.fromEntries(Object.entries(more).filter(([, v]) => v !== undefined)) };
}
export const findCall = (s: Search): Call => ({ op: "item_bank.find", input: inputOf(s) });
/** The search as a read of a draft. */
export const searchRead = (name: string, s: Search): Read => ({ name, from: "op", call: findCall(s) });

const missing = z.looseObject({ missing: z.looseObject({ types: z.array(z.looseObject({ type: z.union([z.string(), z.number()]), unit: z.string() })) }) });
const isKey = (s: string): boolean => /^[0-9]{1,32}$/.test(s);
/**
 * The types of which the cache lacks pages and whose unit it knows, by the answer of the search. One without a unit ("not known") a fill
 * leaves out without a word, so his press would fetch nothing; it goes on standing under `missing`.
 */
export const missingTypes = (answer: unknown): string[] => [...new Set((missing.safeParse(answer).data?.missing.types ?? []).filter((t) => isKey(t.unit)).map((t) => String(t.type)).filter(isKey))];
/** "Fetch 50": the missing types and nothing else. Null: nothing is missing, or nobody can say what, and then nothing is fetched. */
export function fillCall(s: Search, answer: unknown): Call | null {
  const types = missingTypes(answer).slice(0, 32);
  return types.length ? { op: "item_bank.fill", input: { ...inputOf({ ...s, want: { by: "types", types } }), limit: FETCH } } : null;
}
