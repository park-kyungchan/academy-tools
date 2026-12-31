/** A made-up device for tests and the rehearsal: any size, any part missing, taps in memory. */
import type { Press } from "../messages/press.ts";
import { PORT_PARTS, type DevicePort, type NotHere, type Shape } from "./port.ts";

/** Sizes every screen is tried on (DESIGN, "Any phone"); the last one is no phone that exists. */
export const SIZES: Readonly<Record<string, Shape>> = {
  tall: { width: 360, height: 880, fold: "flat" }, shorter: { width: 360, height: 760, fold: "half" }, cover: { width: 374, height: 360, fold: "unknown" },
  wide: { width: 430, height: 932, fold: "unknown" }, made_up: { width: 512, height: 641, fold: "unknown" },
};
const nothing: NotHere = { here: false, why: "no_such_thing" };

export function madeUpDevice(o: { shape?: Shape; without?: readonly (typeof PORT_PARTS)[number][]; says?: string; line?: { on: boolean }; /** The voice begins and then fails so. */ deaf?: "not_allowed" | "failed" } = {}): DevicePort & { notices: string[]; copied: string[] } {
  const no = (p: (typeof PORT_PARTS)[number]): boolean => o.without?.includes(p) ?? false;
  const kept = new Map<string, Press>(), holds = new Map<string, number>(), files = new Map<string, Blob>(), notices: string[] = [], copied: string[] = [];
  return {
    notices, copied,
    photo: () => Promise.resolve(no("photo") ? nothing : { here: true, file: new Blob(["invented"]), digest: "4".repeat(64), taken_at: "2027-01-11T11:01:00Z" }),
    voice: (_language, heard, failed) => { if (no("voice")) return nothing; if (o.deaf) failed?.(o.deaf); else heard(o.says ?? "Wants shorter homework", true); return { here: true, stop: () => {} }; },
    notice: (title, text) => { if (no("notice")) return Promise.resolve(nothing); notices.push(`${title}: ${text}`); return Promise.resolve({ here: true }); },
    shape: () => o.shape ?? SIZES["tall"]!, onShape: () => () => {},
    wake: () => Promise.resolve(no("wake") ? nothing : { here: true, release: () => {} }),
    copy: (text) => { if (no("copy")) return Promise.resolve(nothing); copied.push(text); return Promise.resolve({ here: true }); },
    online: () => o.line?.on ?? true, onOnline: () => () => {},
    files: {
      keep: (digest, file) => { if (no("files")) return Promise.resolve(nothing); files.set(digest, file); return Promise.resolve({ here: true }); },
      get: (digest) => { const file = files.get(digest); return Promise.resolve(no("files") || !file ? nothing : { here: true, file }); },
      drop: (digest) => { files.delete(digest); return Promise.resolve(no("files") ? nothing : { here: true }); },
    },
    taps: {
      keep: (p, holdUntil) => {
        if (no("taps")) return Promise.resolve(nothing);
        kept.set(p.tap, p);
        if (holdUntil !== undefined) holds.set(p.tap, holdUntil); else holds.delete(p.tap);
        return Promise.resolve({ here: true });
      },
      all: () => {
        if (no("taps")) return Promise.resolve(nothing);
        const holdUntil = Object.fromEntries(holds);
        return Promise.resolve({ here: true, taps: [...kept.values()], ...(holds.size > 0 ? { holdUntil } : {}) });
      },
      drop: (tap) => { kept.delete(tap); holds.delete(tap); return Promise.resolve(no("taps") ? nothing : { here: true }); },
    },
  };
}
