/** A photo that is kept after all, and the two stores of the browser when they fail. */
import { expect, test } from "bun:test";
import { madeUpDevice } from "../../contract/device/made-up.ts";
import { webDevice } from "../../contract/device/web.ts";
import { PUPILS } from "../../contract/invented/class.ts";
import { press as pressForm, type Press } from "../../contract/messages/press.ts";
import { Outbox } from "../outbox.ts";

const wait = (ms = 5): Promise<void> => new Promise((r) => setTimeout(r, ms));

test("R73 when the photo is kept after all, the page is told", async () => {
  const device = madeUpDevice(), keep = device.files.keep;
  // Slow enough that nothing else tells the page in between.
  device.files.keep = async (d, f) => { await wait(20); return keep(d, f); };
  const seen: number[] = [];
  const out: Outbox = new Outbox(device, { press: () => new Promise(() => {}), outbox: () => new Promise(() => {}), here: async () => {} }, { answer: () => {}, change: () => void seen.push(out.held) });
  const photo: Press = pressForm.parse({ do: "keep_photo", tap: "tap-k3b-photo", at: "2027-01-11T09:00:00Z", device: "phone", saw: {}, kind: "marked_sheet", student: PUPILS.rigel.key, digest: "5".repeat(64) });
  out.carry(photo, new Blob(["pixels"]));
  out.add(photo);
  expect(out.held).toBe(0);
  await wait(60);
  expect(seen).toEqual([1]);
  out.close();
});

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any -- a browser of the test's own making
/** As much of the browser table as the port uses. `fails`: the name of the error at opening or at each request. */
function browser(o: { version?: number; fails?: { at: "open" | "request"; name: string } } = {}) {
  const made: string[] = [], closed: number[] = [], error = (name: string): Error => Object.assign(new Error("invented"), { name });
  const request = (result: unknown, fail?: string, then?: () => void): Any => {
    const r: Any = { result, error: null };
    setTimeout(() => { if (fail) { r.error = error(fail); r.onerror(); } else r.onsuccess(); then?.(); });
    return r;
  };
  const db = {
    createObjectStore: (name: string) => { made.push(name); return { createIndex: () => {} }; },
    close: () => void closed.push(1),
    transaction: () => {
      const t: Any = { error: null };
      const act = (): Any => {
        const fail = o.fails?.at === "request" ? o.fails.name : undefined;
        return request(undefined, fail, () => setTimeout(() => { if (fail) { t.error = error(fail); t.onabort(); } else t.oncomplete(); }));
      };
      t.objectStore = () => ({ put: act, get: act, delete: act });
      return t;
    },
  };
  const table = { open: () => {
    const r: Any = { result: db, error: null };
    setTimeout(() => {
      if (o.fails?.at === "open") { r.error = error(o.fails.name); r.onerror(); return; }
      if (o.version !== undefined) r.onupgradeneeded({ oldVersion: o.version });
      r.onsuccess();
    });
    return r;
  } };
  return { made, closed, device: webDevice({ ["indexed" + "DB"]: table } as never) };
}

test("R72 an upgrade makes only the stores that the old database lacks", async () => {
  const stores: string[][] = [];
  for (const version of [0, 1, 2]) { const b = browser({ version }); await b.device.files.drop("x"); stores.push(b.made); }
  expect(stores).toEqual([["taps", "files"], ["files"], []]);
});

test("R73 a store of files that fails says so, and never throws", async () => {
  const no = (why: string) => ({ here: false, why });
  for (const at of ["open", "request"] as const) for (const [name, why] of [["QuotaExceededError", "failed"], ["NotAllowedError", "not_allowed"]] as const) {
    const { device, closed } = browser({ fails: { at, name } });
    expect([await device.files.keep("d", new Blob()), await device.files.get("d"), await device.files.drop("d")]).toEqual([no(why), no(why), no(why)] as never);
    await wait();
    expect(closed.length).toBe(at === "open" ? 0 : 3);
  }
  expect((await webDevice({}).files.keep("d", new Blob())).here).toBe(false);
});

test("R72 a voice that cannot begin, or fails, says why", () => {
  const why: string[] = [];
  let heard: Any;
  class Recognizer { onerror: Any; onresult: Any; start() { heard = this; } stop() {} }
  class Refused extends Recognizer { override start() { throw Object.assign(new Error("invented"), { name: "NotAllowedError" }); } }
  class Broken extends Recognizer { override start() { throw new Error("invented"); } }
  expect([webDevice({}), webDevice({ ["Speech" + "Recognition"]: Refused } as never), webDevice({ ["webkitSpeech" + "Recognition"]: Broken } as never)].map((d) => d.voice("ko-KR", () => {}))).toEqual([{ here: false, why: "no_such_thing" }, { here: false, why: "not_allowed" }, { here: false, why: "failed" }] as never);
  expect(webDevice({ ["Speech" + "Recognition"]: Recognizer } as never).voice("ko-KR", () => {}, (w) => why.push(w)).here).toBe(true);
  for (const error of ["not-allowed", "service-not-allowed", "network"]) heard.onerror({ error });
  expect(why).toEqual(["not_allowed", "not_allowed", "failed"]);
});
