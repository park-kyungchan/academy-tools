/** Small words for writing an `ontology-schema/v1` file without repeating its form. */
import { BYTES } from "../bounds.ts";

export type Json = null | boolean | number | string | Json[] | { [k: string]: Json };
export type Obj = { [k: string]: Json };

export const ref = (t: string): Json => ({ ref: t });
export const val = (t: string): Json => ({ value_type: t });
export const list = (t: Json): Json => ({ array: t });
export const struct = (f: Obj): Json => ({ struct: f });

export interface Prop { type: Json; required: boolean; description?: string; max_bytes?: number; restricted?: true }

/** A property. Text gets a bound in bytes, because an unbounded text would hit the bound of the whole object. */
export function p(type: Json, description: string, o: { req?: boolean; max?: number; pii?: boolean } = {}): Prop {
  const max = o.max ?? (type === "string" ? BYTES.title : undefined);
  return {
    type, required: o.req ?? false, description,
    ...(max ? { max_bytes: max } : {}),
    ...(o.pii ? { restricted: true as const } : {}),
  };
}
export const must = (type: Json, description: string, o: { max?: number; pii?: boolean } = {}): Prop =>
  p(type, description, { ...o, req: true });

export interface Criterion { code: string; message: string; all?: Json[]; any?: Json[]; none?: Json[] }
export const present = (x: string): Json => ({ present: x });
export const eq = (a: Json, b: Json): Json => ({ eq: [a, b] });
export const ne = (a: Json, b: Json): Json => ({ ne: [a, b] });
export const isIn = (a: Json, b: Json[]): Json => ({ in: [a, b] });
export const ask = (fn: string, args: Obj): Json => ({ fn, args });

export const need = (code: string, message: string, ...all: Json[]): Criterion => ({ code, message, all });
export const oneOf = (code: string, message: string, ...any: Json[]): Criterion => ({ code, message, any });
export const never = (code: string, message: string, ...none: Json[]): Criterion => ({ code, message, none });
export const absent = (x: string): Json => ({ none: [present(x)] });
export const both = (...all: Json[]): Json => ({ all });

/** The named object is there. */
export const exists = (param: string): Criterion =>
  need(`${param}_missing`, `Name an existing ${param}.`, { exists: `$${param}` });
/** Absent, or there. */
export const optional = (param: string): Criterion =>
  oneOf(`${param}_missing`, `Name an existing ${param}, or none.`, absent(`$${param}`), { exists: `$${param}` });
/** A key that is taken is refused by name, so a retry under another tap id cannot overwrite. */
export const fresh = (param = "this"): Criterion =>
  never(`${param === "this" ? "" : `${param}_`}exists_already`, "This key is taken; an existing record is not overwritten.", { exists: `$${param}` });
/** The engine does not check a list of references (facts-store-trial, section 2), so a function is asked first. */
export function listed(param: string, type: string, required: boolean): Criterion {
  const known = eq(ask(`sql_missing_${type}`, { list: `$${param}` }), 0);
  const say = `Every entry of ${param} must be recorded first.`;
  // A function asked with an absent list cannot be evaluated, and that refuses the whole action.
  return required ? need(`${param}_unknown`, say, known) : oneOf(`${param}_unknown`, say, absent(`$${param}`), both(present(`$${param}`), known));
}
