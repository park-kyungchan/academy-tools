/**
 * The wrong answers of a pupil who has more of them than one answer of the store may hold (`sql_clinic_sources`: 256 KiB, some 480 answers).
 * The bound stands in the schema, and a higher one is a new version of it, which the way back of an older release does not read. So the same
 * question is put to his own objects, read from the store in parts, by the very text that the schema has for it: no second rule stands here.
 */
import { join } from "node:path";
import { storeRef } from "../contract/keys.ts";
import { MemoryStore, type StoredObject } from "../contract/store/memory.ts";
import type { Store } from "./store.ts";

export const CLINIC_SOURCES = "sql_clinic_sources";
let schema: Promise<unknown> | null = null;

/**
 * Null when not all that is his came: a part would look like the whole. So the store's refusal stays also where the text itself ends
 * (it gives the newest 1000), and where it passes over an answer because its test does not name him.
 */
export async function clinicSources(store: Required<Pick<Store, "namingWhole" | "gets">>, student: string): Promise<unknown> {
  const m = new MemoryStore(await (schema ??= Bun.file(join(import.meta.dir, "../contract/schema/academy-memory.v7.json")).json()));
  let whole = true;
  const his = async (type: string): Promise<readonly StoredObject[]> => {
    const r = await store.namingWhole(type, "student", storeRef("student", student));
    whole &&= r.whole;
    m.take(type, r.objects);
    return r.objects;
  };
  /** What the member of these objects names, each once. */
  const named = async (type: string, member: string, from: readonly StoredObject[]): Promise<readonly StoredObject[]> => {
    const keys = [...new Set(from.flatMap((o) => { const to = o.props[member] as { native_key: string } | undefined; return to ? [to.native_key] : []; }))];
    const found = (await store.gets(keys.map((key) => ({ type, key })))).filter((o) => o !== null);
    m.take(type, found);
    return found;
  };
  const [answers, sittings] = await Promise.all([his("attempt_item"), his("sitting"), his("student_book"), his("textbook_binding")]);
  if (!whole) return null;
  await Promise.all([
    named("item", "item", answers).then((items) => named("item_type", "item_type", items)),
    named("book_unit", "section", [...answers, ...sittings]).then((units) => named("book_edition", "edition", units)),
  ]);
  const rows = m.fn(CLINIC_SOURCES, { student }) as unknown[];
  return rows.length === answers.filter((a) => a.props["result"] === "wrong" || a.props["result"] === "blank").length ? rows : null;
}
