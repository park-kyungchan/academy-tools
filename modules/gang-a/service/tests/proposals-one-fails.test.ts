/** R33: what goes wrong with one pupil's rows takes no other pupil's proposals away. */
import { afterEach, expect, test } from "bun:test";
import { PUPILS } from "../../contract/invented/class.ts";
import { StoreAway } from "../store.ts";
import { House, until } from "./house.ts";

let h: House | undefined;
afterEach(async () => { await h?.close(); h = undefined; });

test.each([
  ["rows that cannot be read", (): Error => new Error("not_canonical: undefined")],
  ["a function over its own time", (): Error => new StoreAway("function_timeout", false)],
])("R33 %s cost only that pupil's proposals", async (_, fault) => {
  h = new House();
  const read = h.behind.store.fn.bind(h.behind.store), about = `student:${PUPILS.rigel.key}`, broken = `student:${PUPILS.vega.key}`;
  h.behind.store.fn = async (name, p, press) => {
    if (name === "sql_clinic_sources" && (p as { student?: string }).student === PUPILS.vega.key) throw fault();
    return read(name, p, press);
  };
  await h.open();
  await until("the others have theirs", async () => (await h!.board(1)).proposals.some((x) => x.object === about));
  expect((await h.board(1)).proposals.some((x) => x.object === broken)).toBe(false);
});
