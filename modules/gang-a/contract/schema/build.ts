/**
 * Builds the candidate of version 7: version 6 as it is installed, and what this directory adds.
 *   bun contract/schema/build.ts          writes academy-memory.v7.json
 *   bun contract/schema/build.ts --check  says whether the file is what the sources give
 * Version 6 is only added to, so the terminal way keeps working on a store of version 7.
 */
import { join } from "node:path";
import { actions, RUNNER_ACTIONS } from "./actions.ts";
import type { Json, Obj } from "./dsl.ts";
import { functions } from "./functions.ts";
import { addedProps, links, types, valueTypes } from "./types.ts";

export const V6_PATH = join(import.meta.dir, "../../../../ontology/academy-memory.schema.json");
export const V7_PATH = join(import.meta.dir, "academy-memory.v7.json");

/**
 * What a model may ask while it writes a card: the units of a book and the standards in use with their wording. Nothing of a pupil, and
 * so no decision: its `seen`, `reason` and `proposal` are texts about one. What a card needs of a pupil the service gives it by itself.
 */
const CARD_FUNCTIONS = ["sql_book", "sql_standards"];
const CARD_TYPES = ["book_unit", "standard", "standard_version"];

type Schema = { [k: string]: Obj } & { grants: Json; version: number };

export function buildV7(v6: unknown): Json {
  const s = structuredClone(v6) as unknown as Schema;
  const add = (section: string, name: string, value: Json): void => {
    const at = s[section]!;
    if (name in at) throw new Error(`${section}/${name} exists in version 6; version 7 only adds`);
    at[name] = value;
  };
  s.version = 7;
  (s as unknown as Obj)["pii_classification"] = "restricted";
  for (const [n, v] of Object.entries(valueTypes)) add("value_types", n, v);
  for (const [n, t] of Object.entries(types))
    add("object_types", n, {
      description: t.description, owner: "ontology", primary_key: { from: t.key === "caller" ? "/native_key" : "$action_id" },
      title: t.title, properties: t.props as unknown as Json,
    });
  for (const [type, props] of Object.entries(addedProps)) {
    const at = (s["object_types"]![type] as { properties: Obj }).properties;
    for (const [n, d] of Object.entries(props)) at[n] = d as unknown as Json;
  }
  for (const [name, from, via, to, reverse] of links) {
    const many = "array" in (types[from]!.props[via]!.type as Obj);
    add("link_types", name, { from, via, to, cardinality: many ? "many_to_many" : "many_to_one", names: { forward: name, reverse } });
  }
  for (const [n, a] of Object.entries(actions)) add("action_types", n, a as unknown as Json);
  for (const [n, f] of Object.entries(functions)) add("functions", n, { kind: "sql", ...f });

  const names = (section: string): Json => Object.keys(s[section]!).sort();
  const grant = (role: string, read: Json, acts: Json, fns: Json): Json => ({ principal: "agent", scope: {}, role, read, derive: read, actions: acts, functions: fns });
  s.grants = [
    grant("academy", names("object_types"), names("action_types"), names("functions")),
    // The runner has no way to press: it cannot decide, approve, request, cancel or say yes.
    grant("academy_runner", names("object_types"), [...RUNNER_ACTIONS].sort(), names("functions")),
    // A model writes a card from this and nothing else.
    grant("academy_card", CARD_TYPES, [], CARD_FUNCTIONS),
  ];
  return s as unknown as Json;
}

export const render = (schema: Json): string => `${JSON.stringify(schema, null, 1)}\n`;

if (import.meta.main) {
  const text = render(buildV7(await Bun.file(V6_PATH).json()));
  if (process.argv.includes("--check")) {
    const same = (await Bun.file(V7_PATH).text()) === text;
    console.log(same ? "ok" : "schema_not_built: run bun contract/schema/build.ts");
    process.exit(same ? 0 : 1);
  }
  await Bun.write(V7_PATH, text);
  const s = JSON.parse(text) as Record<string, object>;
  console.log(["object_types", "link_types", "action_types", "functions"].map((k) => `${Object.keys(s[k]!).length} ${k}`).join(", "));
}
