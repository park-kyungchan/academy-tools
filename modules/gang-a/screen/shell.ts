/**
 * Keeps the files of the page on the device, so that it opens while its server is away. It runs beside the page, as `shell.js` (build.ts).
 * Rule: the server comes first, always; only the page's own files are kept, never an answer of the service, and with a new version all of them anew.
 */

/** Longer than this for a file that lies here, and he gets the one that lies here. */
export const PATIENCE_MS = 4_000;
export interface Shelf { get(path: string): Promise<Response | undefined>; put(path: string, r: Response): Promise<unknown>; clear(): Promise<unknown> }

/** Under which name a request is kept; null for one that is none of ours: what the service answers goes past, and so does all that is no reading. */
export function fileOf(method: string, url: string, origin: string, goes: boolean): string | null {
  const u = new URL(url);
  return method !== "GET" || u.origin !== origin || u.pathname.startsWith("/api/") ? null : goes ? "/" : u.pathname;
}
/** 502 to 504 come from what stands between: it found no service. 403: he is not let in, so nothing stays here either. */
export async function answer(path: string, ask: () => Promise<Response>, shelf: Shelf, patience = PATIENCE_MS): Promise<Response> {
  const asked = ask().then(async (r) => {
    if (r.status === 403) await shelf.clear();
    if (r.status === 200) await shelf.put(path, r.clone());
    return r;
  });
  const away = (r: Response): boolean => r.status >= 502 && r.status <= 504;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const slow = new Promise<null>((r) => { timer = setTimeout(() => r(null), patience); });
  try {
    const r = await Promise.race([asked, slow]);
    if (r && !away(r)) return r;
    return (await shelf.get(path)) ?? r ?? (await asked);
  } catch (e) {
    const kept = await shelf.get(path);
    if (kept) return kept;
    throw e;
  } finally { clearTimeout(timer); }
}

// ---- Only as shell.js: build.ts writes the version and the files in ----
declare const SHELL: { version: string; files: string[] };
interface Waits extends Event { waitUntil(p: Promise<unknown>): void }
interface Asked extends Waits { request: Request; respondWith(r: Promise<Response>): void }
if (typeof SHELL !== "undefined") {
  const here = globalThis as unknown as { skipWaiting(): Promise<void>; clients: { claim(): Promise<void> }; location: Location; addEventListener(type: string, f: (e: never) => void): void }, NAME = `gang-a-page-${SHELL.version}`;
  const shelf: Shelf = { get: async (p) => (await caches.open(NAME)).match(p), put: async (p, r) => (await caches.open(NAME)).put(p, r), clear: () => caches.delete(NAME) };
  here.addEventListener("install", (e: Waits) => e.waitUntil(caches.open(NAME).then((c) => c.addAll(SHELL.files)).then(() => here.skipWaiting())));
  here.addEventListener("activate", (e: Waits) => e.waitUntil(caches.keys().then((all) => Promise.all(all.filter((n) => n.startsWith("gang-a-page-") && n !== NAME).map((n) => caches.delete(n)))).then(() => here.clients.claim())));
  here.addEventListener("fetch", (e: Asked) => { const path = fileOf(e.request.method, e.request.url, here.location.origin, e.request.mode === "navigate"); if (path !== null) e.respondWith(answer(path, () => fetch(e.request), shelf)); });
}
