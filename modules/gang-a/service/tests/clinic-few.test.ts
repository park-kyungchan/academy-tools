/** "Fill" proposes the clinic that the page begins with, not every open wrong answer (his, 2026-12-26). */
import { afterEach, expect, test } from "bun:test";
import { ITEM_TYPES, PUPILS } from "../../contract/invented/class.ts";
import { House, until } from "./house.ts";

let h: House | undefined;
afterEach(async () => { await h?.close(); h = undefined; });

test("a pupil with many open tests is proposed the newest ones that fit on one paper", async () => {
  h = new House();
  const read = h.behind.store.fn.bind(h.behind.store);
  const rows = ["2026-11-30", "2026-12-07", "2026-12-14", "2026-12-21"].flatMap((taken_on, t) => Array.from({ length: 6 }, (_, i) => ({
    sitting: `t${t}`, label: `t${t}`, kind: "section", taken_on, section: "ZZ01|11|1", answer: `a-${t}-${i}`, item: `90000000${t}${i}`, item_type: ITEM_TYPES[0].key, state: "open", copied: 0, number: i + 1,
  })));
  h.behind.store.fn = async (name, p, press) => name === "sql_clinic_sources" && (p as { student?: string }).student === PUPILS.rigel.key ? rows : read(name, p, press);
  await h.open();
  const mine = async () => (await h!.board(1)).proposals.find((x) => x.object === `student:${PUPILS.rigel.key}` && x.rule.startsWith("clinic_from_wrong"));
  await until("his clinic is proposed", async () => (await mine()) !== undefined);
  const value = (await mine())!.value as { sources: string[]; items: string[] };
  expect([value.sources.toSorted(), value.items.length]).toEqual([["t2", "t3"], 12]);
});
