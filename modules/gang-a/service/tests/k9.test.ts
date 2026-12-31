/**
 * Order K9a service tests: point 8 (earlier print has what, when, printer from earlier effect).
 */
import { expect, test } from "bun:test";
import { TODAY } from "../../contract/invented/class.ts";
import type { StoredObject } from "../../contract/store/memory.ts";
import { Effects } from "../effects.ts";
import { Events } from "../events.ts";
import type { Store } from "../store.ts";

test("K9.8 Effects.refresh fills what, when, and printer of EffectLine.earlier from the earlier effect itself", async () => {
  const objects = new Map<string, StoredObject>([
    ["paper:p-old", { key: "p-old", revision: "rp1", props: { title: "Unit 3 Clinic" } }],
    ["effect:e-old", {
      key: "e-old", revision: "ro1", props: {
        kind: "print", job: "print", subject: "s-1", thing: "p-old", day: "2027-01-09",
        recipient: "printer:hall", digest: "0".repeat(64), base: "",
        content: JSON.stringify({ printer: "Hall Laser" }), uses: [],
        papers: [{ type: "paper", native_key: "p-old" }],
        state: "uncertain", requested_at: "2027-01-09T09:15:00Z", sending_at: "2027-01-09T09:15:05Z",
        yes_at: "2027-01-09T09:15:00Z", turn_at: "2027-01-09T09:15:01Z", not_there_at: "",
        held: false, ask_him: true, ask_why: "how_many_sheets", sheets_total: 3, reason: "timeout",
      },
    }],
    ["effect:e-new", {
      key: "e-new", revision: "rn1", props: {
        kind: "print", job: "print", subject: "s-1", thing: "p-new", day: TODAY,
        recipient: "printer:desk", digest: "1".repeat(64), base: "",
        content: JSON.stringify({ printer: "Desk Printer" }), uses: [],
        papers: [{ type: "paper", native_key: "p-new" }],
        state: "refused", requested_at: `${TODAY}T09:30:00Z`,
        yes_at: `${TODAY}T09:30:00Z`, turn_at: `${TODAY}T09:30:01Z`, not_there_at: "",
        held: false, ask_him: false, sheets_total: 2, reason: "print_earlier_unclear",
        there: "e-old: 3\nmissing-id: 1",
      },
    }],
  ]);
  const store = {
    get: (t: string, k: string) => Promise.resolve(objects.get(`${t}:${k}`) ?? null),
    fn: (name: string) => Promise.resolve(name === "sql_effects_open" ? [{ key: "e-new", revision: "rn1" }] : []),
  } as unknown as Store;

  const events = new Events(0);
  const told: unknown[] = [];
  const origTell = events.tell.bind(events);
  events.tell = (e, scope, teacher) => { told.push(e); origTell(e, scope, teacher); };
  const effects = new Effects(store, events, () => new Date(`${TODAY}T09:31:00Z`));
  await effects.refresh();
  const evt = told.find((e) => (e as { is?: string; line?: { effect: string } }).is === "effect" && (e as { line: { effect: string } }).line.effect === "e-new") as { line: { earlier?: unknown } } | undefined;
  expect(evt?.line.earlier).toEqual([
    { print: "e-old", sheets: 3, what: "Unit 3 Clinic", when: "2027-01-09T09:15:05Z", printer: "Hall Laser" },
    { print: "missing-id", sheets: 1 },
  ]);
});
