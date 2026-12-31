/** The device port of an ordinary browser. Everything is looked for at the call, so an old browser says "not here". */
import type { Press } from "../messages/press.ts";
import type { DevicePort, Here, NotHere, Shape } from "./port.ts";

const nothing: NotHere = { here: false, why: "no_such_thing" };
const refusedOr = (e: unknown): NotHere => ({ here: false, why: e instanceof Error && e.name === "NotAllowedError" ? "not_allowed" : "failed" });

interface Heard { resultIndex: number; results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }
interface Recognition { lang: string; continuous: boolean; interimResults: boolean; onresult: (e: Heard) => void; onerror: (e: { error: string }) => void; onend: () => void; start(): void; stop(): void }
/** What a browser may have; none of it is taken for granted. */
type Browser = Partial<Pick<Window & typeof globalThis, "document" | "navigator" | "indexedDB" | "Notification" | "crypto" | "innerWidth" | "innerHeight" | "performance" | "fetch" | "addEventListener" | "removeEventListener">> & { SpeechRecognition?: new () => Recognition; webkitSpeechRecognition?: new () => Recognition };

const hex = (b: ArrayBuffer): string => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
const settled = <T>(r: IDBRequest<T>): Promise<T> => new Promise((yes, no) => { r.onsuccess = () => yes(r.result); r.onerror = () => no(r.error ?? new Error("indexeddb")); });

export function webDevice(w: Browser = globalThis as unknown as Browser): DevicePort {
  const nav = w.navigator as (Navigator & { devicePosture?: EventTarget & { type: string } }) | undefined;
  const on = (name: string, f: () => void): (() => void) => {
    w.addEventListener?.(name as "resize", f);
    return () => w.removeEventListener?.(name as "resize", f);
  };
  const shape = (): Shape => ({ width: w.innerWidth ?? 0, height: w.innerHeight ?? 0, fold: nav?.devicePosture ? (nav.devicePosture.type === "folded" ? "half" : "flat") : "unknown" });

  /** The taps, numbered in the order in which he pressed; the tap id is unique, so a tap kept twice is there once. The files by their digest. */
  const table = async (name: "taps" | "files", mode: IDBTransactionMode): Promise<{ store: IDBObjectStore; done: Promise<void> }> => {
    const open = w.indexedDB!.open("gang-a", 2);
    open.onupgradeneeded = (e) => {
      if (e.oldVersion < 1) open.result.createObjectStore("taps", { autoIncrement: true }).createIndex("tap", "tap", { unique: true });
      if (e.oldVersion < 2) open.result.createObjectStore("files");
    };
    const db = await settled(open), t = db.transaction(name, mode);
    const done = new Promise<void>((yes, no) => { t.oncomplete = () => { db.close(); yes(); }; t.onabort = () => { db.close(); no(t.error ?? new Error("indexeddb")); }; });
    // A request that fails is heard first, and the abort behind it has nobody left who waits for it.
    done.catch(() => {});
    return { store: t.objectStore(name), done };
  };
  const inTable = async <T>(mode: IDBTransactionMode, work: (s: IDBObjectStore) => Promise<T>, name: "taps" | "files" = "taps"): Promise<Here<{ value: T }>> => {
    if (!w.indexedDB) return nothing;
    try {
      const { store, done } = await table(name, mode);
      const value = await work(store);
      await done;
      return { here: true, value };
    } catch (e) { return refusedOr(e); }
  };

  /** The kept board lies in a store of its own: the one with the taps keeps its version, so an earlier page still opens it. */
  const inBoard = async <T>(mode: IDBTransactionMode, work: (s: IDBObjectStore) => IDBRequest<T>): Promise<Here<{ value: T }>> => {
    if (!w.indexedDB) return nothing;
    try {
      const open = w.indexedDB.open("gang-a-board", 1);
      open.onupgradeneeded = () => { open.result.createObjectStore("board"); };
      const db = await settled(open);
      try { return { here: true, value: await settled(work(db.transaction("board", mode).objectStore("board"))) }; } finally { db.close(); }
    } catch (e) { return refusedOr(e); }
  };

  return {
    photo: () => new Promise((answer) => {
      const doc = w.document, subtle = w.crypto?.subtle;
      if (!doc || !subtle) { answer(nothing); return; }
      const field = doc.createElement("input");
      field.type = "file"; field.accept = "image/*"; field.setAttribute("capture", "environment");
      field.oncancel = () => answer({ here: false, why: "given_up" });
      field.onchange = () => {
        const file = field.files?.[0];
        if (!file) { answer({ here: false, why: "given_up" }); return; }
        file.arrayBuffer().then((b) => subtle.digest("SHA-256", b)).then((d) => answer({ here: true, file, digest: hex(d), taken_at: new Date().toISOString().replace(/\.\d+Z$/, "Z") }), (e: unknown) => answer(refusedOr(e)));
      };
      field.click();
    }),
    voice: (language, heard, failed, ended) => {
      const Recognizer = w.SpeechRecognition ?? w.webkitSpeechRecognition;
      if (!Recognizer) return nothing;
      try {
        const r = new Recognizer();
        let stopped = false, errored = false, toldEnd = false;
        r.lang = language; r.continuous = true; r.interimResults = true;
        r.onresult = (e) => { for (let i = e.resultIndex; i < e.results.length; i++) heard(e.results[i]![0]!.transcript, e.results[i]!.isFinal); };
        r.onerror = (e) => { errored = true; failed?.(e.error === "not-allowed" || e.error === "service-not-allowed" ? "not_allowed" : "failed"); };
        r.onend = () => { if (stopped || errored || toldEnd) return; toldEnd = true; if (ended) ended(); else failed?.("given_up"); };
        r.start();
        return { here: true, stop: () => { stopped = true; r.stop(); } };
      } catch (e) { return refusedOr(e); }
    },
    notice: async (title, text) => {
      const N = w.Notification;
      if (!N) return nothing;
      try {
        if ((N.permission === "granted" ? "granted" : await N.requestPermission()) !== "granted") return { here: false, why: "not_allowed" };
        // On a phone only the service worker may show one; `new Notification` throws there.
        const worker = await nav?.serviceWorker?.getRegistration();
        if (worker) await worker.showNotification(title, { body: text }); else new N(title, { body: text });
        return { here: true };
      } catch (e) { return refusedOr(e); }
    },
    shape,
    onShape: (changed) => {
      const tell = (): void => changed(shape()), off = on("resize", tell);
      nav?.devicePosture?.addEventListener("change", tell);
      return () => { off(); nav?.devicePosture?.removeEventListener("change", tell); };
    },
    wake: async () => {
      if (!nav?.wakeLock) return nothing;
      try { const lock = await nav.wakeLock.request("screen"); return { here: true, release: () => void lock.release() }; } catch (e) { return refusedOr(e); }
    },
    copy: async (text) => {
      // Without https the browser has no clipboard at all.
      if (!nav?.clipboard) return nothing;
      try { await nav.clipboard.writeText(text); return { here: true }; } catch (e) { return refusedOr(e); }
    },
    online: () => nav?.onLine ?? true,
    onOnline: (back) => on("online", back),
    files: {
      keep: async (digest, file) => { const r = await inTable("readwrite", (s) => settled(s.put(file, digest)), "files"); return r.here ? { here: true } : r; },
      get: async (digest) => { const r = await inTable("readonly", (s) => settled(s.get(digest) as IDBRequest<Blob | undefined>), "files"); return !r.here ? r : r.value ? { here: true, file: r.value } : nothing; },
      drop: async (digest) => { const r = await inTable("readwrite", (s) => settled(s.delete(digest)), "files"); return r.here ? { here: true } : r; },
    },
    taps: {
      // A tap kept twice is the same tap: it stays in its place, as it is now. The outbox writes a waiting one anew when an earlier one is answered.
      keep: async (p, holdUntil) => {
        const stored = holdUntil !== undefined ? { ...p, __hold_until: holdUntil } : p;
        const r = await inTable("readwrite", async (s) => { const k = await settled(s.index("tap").getKey(p.tap)); await settled(k === undefined ? s.add(stored) : s.put(stored, k)); });
        return r.here ? { here: true } : r;
      },
      all: async () => {
        const r = await inTable("readonly", (s) => settled(s.getAll() as IDBRequest<(Press & { __hold_until?: number })[]>));
        if (!r.here) return r;
        const holds: Record<string, number> = {};
        const taps = r.value.map((row) => {
          if (typeof row.__hold_until === "number" && Number.isFinite(row.__hold_until)) {
            holds[row.tap] = row.__hold_until;
            const { __hold_until: _u, ...clean } = row;
            return clean as Press;
          }
          return row as Press;
        });
        return { here: true, taps, ...(Object.keys(holds).length > 0 ? { holdUntil: holds } : {}) };
      },
      drop: async (tap) => { const r = await inTable("readwrite", async (s) => { const k = await settled(s.index("tap").getKey(tap)); if (k !== undefined) await settled(s.delete(k)); }); return r.here ? { here: true } : r; },
    },
    board: {
      keep: async (kept) => { const r = await inBoard("readwrite", (s) => s.put(kept, "today")); return r.here ? { here: true } : r; },
      get: async () => { const r = await inBoard("readonly", (s) => s.get("today") as IDBRequest<unknown>); return r.here ? { here: true, kept: r.value ?? null } : r; },
      drop: async () => { const r = await inBoard("readwrite", (s) => s.clear()); return r.here ? { here: true } : r; },
    },
    shell: async (script) => { if (!nav?.serviceWorker) return nothing; 
      // On the first visit the letters came before the keeper stood: once it stands they are asked for again, or the page would come back without them.
      if (!nav.serviceWorker.controller) nav.serviceWorker.addEventListener("controllerchange", () => { for (const e of w.performance?.getEntriesByType("resource") ?? []) if (/^https?:[^?#]*\/fonts\//.test(e.name)) void w.fetch?.(e.name).catch(() => {}); }, { once: true });
      try { await nav.serviceWorker.register(script); return { here: true }; } catch (e) { return refusedOr(e); }
    },
  };
}
