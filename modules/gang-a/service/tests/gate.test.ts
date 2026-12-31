import { afterAll, beforeAll, expect, spyOn, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, readlinkSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { itemKey, PUPILS, TEACHER } from "../../contract/invented/class.ts";
import { complete } from "../../contract/invented/play.ts";
import { storeRef } from "../../contract/keys.ts";
import { book as bookForm, ROUTES } from "../../contract/messages/api.ts";
import { press as pressSchema } from "../../contract/messages/press.ts";
import { nobodyAnswers } from "../jobs.ts";
import { startService } from "../service.ts";
import { readSettings, serviceSettings } from "../settings.ts";
import { House, LOGIN, note, ORIGIN, stepOf, until } from "./house.ts";

let h: House;
beforeAll(async () => {
  h = new House();
  const page = join(h.dir, "page");
  mkdirSync(join(page, "parts"), { recursive: true });
  writeFileSync(join(page, "index.html"), "<!doctype html><title>Gang-A</title>");
  writeFileSync(join(page, "parts", "board.js"), "export {};");
  h.settings.page = page;
  await h.open({ ops: { ...nobodyAnswers, picture: (of) => Promise.resolve(PICTURES[JSON.stringify(of)] ?? null) } });
});
/** What the runner has: the card of the first item, and one page of the invented sheet. An SVG is none that a page may show. */
const PNG = Buffer.concat([Buffer.from("\x89PNG\r\n\x1a\n", "latin1"), Buffer.from("an invented card")]), PICTURES: Record<string, Uint8Array> = {};
afterAll(() => h.close());

const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from("an invented sheet")]);
const digestOf = (b: Uint8Array): string => createHash("sha256").update(b).digest("hex");
const paths = Object.values(ROUTES).map(([method, path]) => ({ method, path: path.replace(":kind", "homework_check").replace(":digest", digestOf(path.includes("photo") ? PNG : JPEG)).replace(":n", "1").replace(":item", itemKey(1)) }));
const body = (method: string): { body?: unknown } => (method === "GET" ? {} : { body: {} });

Object.assign(PICTURES, { [JSON.stringify({ item: itemKey(1) })]: PNG, [JSON.stringify({ item: itemKey(2) })]: Buffer.from("<svg onload='x'/>"), [JSON.stringify({ digest: digestOf(JPEG), n: 1 })]: PNG });
test("G17 a photo, a page and a card come as the picture they are, and nothing else does", async () => {
  const get = async (path: string) => { const r = await h.ask(path); return [r.status, r.headers.get("content-type")]; };
  await h.ask(`/api/photo/${digestOf(PNG)}`, { method: "PUT", body: PNG });
  expect(await get(`/api/photo/${digestOf(PNG)}`)).toEqual([200, "image/png"]);
  expect(await get(`/api/card/${itemKey(1)}`)).toEqual([200, "image/png"]);
  expect(await get(`/api/page/${digestOf(JPEG)}/1`)).toEqual([200, "image/png"]);
  for (const path of [`/api/card/${itemKey(2)}`, `/api/card/${itemKey(3)}`, `/api/page/${digestOf(JPEG)}/2`, `/api/page/${digestOf(JPEG)}/0`, `/api/page/x/1`, `/api/photo/${"0".repeat(64)}`, "/api/photo/..%2fwork.jsonl"]) expect({ path, status: (await get(path))[0] }).toEqual({ path, status: 404 });
});
async function isAnswered(calls: typeof paths): Promise<void> {
  for (const { method, path } of calls) {
    const r = await h.ask(path, { method, ...body(method) });
    expect({ path, missing: r.status === 404 || r.status === 403 || r.status >= 500 }).toEqual({ path, missing: false });
    await r.body?.cancel();
  }
}
test("G9 every call of the contract is answered, and nothing else", async () => {
  // A photo is there after it was sent; the pictures of the runner are those that somebody gives.
  await isAnswered(paths);
  for (const [method, path] of [["GET", "/api/press"], ["POST", "/api/board"], ["DELETE", "/api/settings"], ["GET", "/api/job/clinic"], ["POST", "/api/job/no_such_job"], ["GET", "/../main.ts"], ["GET", "/%2e%2e/state/taps.jsonl"], ["GET", "/parts"], ["POST", "/"]] as const) {
    expect({ method, path, status: (await h.ask(path, { method, ...(method === "POST" ? { body: { input: {} } } : {}) })).status }).toEqual({ method, path, status: 404 });
  }
});

test("G27 a book comes with its units in their order, is read once, and an unknown one is empty and not remembered", async () => {
  const get = async (edition: string): Promise<unknown> => (await h.ask(`/api/book/${encodeURIComponent(edition)}`)).json(), reads = (): number => h.behind.calls.filter((c) => c === "sql_book").length;
  const from = reads(), one = bookForm.parse(await get("ZZ01"));
  expect(one.edition).toBe("ZZ01");
  expect(one.units).toEqual(h.behind.play.fn("sql_book", { edition: "ZZ01" }) as typeof one.units);
  expect(one.units.length).toBeGreaterThan(5);
  await get("ZZ01");
  expect(reads() - from).toBe(1);
  expect(await get("no|such 책")).toEqual({ edition: "no|such 책", units: [] });
  await get("no|such 책");
  expect(reads() - from).toBe(3);
  expect((await h.ask(`/api/book/${"x".repeat(300)}`)).status).toBe(400);
  // Somebody else wrote: it may have been a book.
  h.behind.play.batch({ request_id: "elsewhere-book", actions: [{ request_id: "1", action_type: "keep_field_note", parameters: { this: storeRef("field_note", "n-elsewhere"), kind: "thought", way: "typed", text: "x", noted_at: "2027-01-11T09:00:00Z", teacher: storeRef("teacher", TEACHER), device: "terminal" } }] }, "2027-01-11T09:00:00Z");
  await until("the book is read anew", async () => { await get("ZZ01"); return reads() - from > 3; });
});

test("G10 only the login of the settings may speak: every other request is 403, also for the page itself", async () => {
  const before = h.behind.calls.filter((c) => c.startsWith("batch")).length;
  const others: Record<string, string | null>[] = [{ "tailscale-user-login": null }, { "tailscale-user-login": "" }, { "tailscale-user-login": "other@tailnet.invalid" }, { "tailscale-user-login": `${LOGIN}, other@tailnet.invalid` }, { "tailscale-user-login": "__proto__" }, { "tailscale-funnel-request": "?1" }];
  for (const headers of others) for (const { method, path } of [...paths, { method: "GET", path: "/" }, { method: "GET", path: "/nothing" }]) {
    const r = await h.ask(path, { method, headers, ...(method === "GET" ? {} : { body: note() }) });
    expect({ headers, path, status: r.status, said: await r.text() }).toEqual({ headers, path, status: 403, said: "" });
  }
  expect(h.behind.calls.filter((c) => c.startsWith("batch")).length).toBe(before);
  // A login is the same in any case of letters.
  expect((await h.ask("/api/health", { headers: { "tailscale-user-login": LOGIN.toUpperCase() } })).status).toBe(200);
});

test("G11 a write needs the page's own origin, and no other page may ask", async () => {
  for (const origin of [null, "null", "https://elsewhere.invalid", `${ORIGIN}.elsewhere.invalid`, ORIGIN.replace("https", "http")]) {
    for (const { method, path } of paths.filter((p) => p.method !== "GET")) expect({ origin, path, status: (await h.ask(path, { method, body: note(), headers: { origin } })).status }).toEqual({ origin, path, status: 403 });
  }
  for (const site of ["cross-site", "same-site"]) expect((await h.ask("/api/board", { headers: { origin: null, "sec-fetch-site": site } })).status).toBe(403);
  // A link in a message may open the page; it may not ask anything.
  expect((await h.ask("/", { headers: { origin: null, "sec-fetch-site": "cross-site" } })).status).toBe(200);
});

test("G12 a body too large is refused, with or without a length, and nothing of it is kept", async () => {
  const large = JSON.stringify({ ...note(), text: "x".repeat(300_000) });
  expect((await h.ask("/api/press", { body: large })).status).toBe(413);
  const parts = new ReadableStream<Uint8Array>({ start(c) { for (let i = 0; i < 10; i++) c.enqueue(new Uint8Array(40_000).fill(32)); c.close(); } });
  expect((await fetch("http://gang-a/api/press", { unix: h.settings.socket, method: "POST", body: parts, headers: { "tailscale-user-login": LOGIN, origin: ORIGIN } } as RequestInit)).status).toBe(413);
  // Below the limit of a request, but above what the store reads: refused by name, not kept for ever.
  const p = note("y"), seen = Array.from({ length: 60 }, () => ({ what: "w".repeat(100), value: "v".repeat(600), key: "k".repeat(200), revision: "r".repeat(200), read_at: "2027-01-11T09:00:00Z" }));
  const judged = complete(stepOf("tap-mira-2"), (id) => h.revision(id));
  expect(await h.press(pressSchema.parse({ ...judged, tap: "tap-too-much", decided: { ...("decided" in judged ? judged.decided : {}), seen } }))).toMatchObject({ is: "refused", code: "too_many_at_once" });
  expect((await h.press(p)).is).toBe("kept");
});

test("G13 the page may load, ask and draw only from its own address, and its files are the ones that were there", async () => {
  const r = await h.ask("/"), policy = r.headers.get("content-security-policy")!;
  expect([r.status, r.headers.get("content-type"), await r.text()]).toEqual([200, "text/html;charset=utf-8", "<!doctype html><title>Gang-A</title>"]);
  expect(policy).toContain("default-src 'none'");
  expect(policy).not.toMatch(/https?:|\*|unsafe/);
  for (const path of ["/", "/parts/board.js", "/api/health", "/nothing"]) {
    const a = await h.ask(path);
    expect({ path, h: ["x-content-type-options", "referrer-policy", "cross-origin-resource-policy", "access-control-allow-origin"].map((n) => a.headers.get(n)) }).toEqual({ path, h: ["nosniff", "no-referrer", "same-origin", null] });
    expect(a.headers.get("content-security-policy")).toBe(policy);
  }
  expect((await h.ask("/api/board")).headers.get("cache-control")).toBe("no-store");
  expect((await h.ask("/", { headers: { "if-none-match": r.headers.get("etag") } })).status).toBe(304);
});

test("G14 the process listens on its socket alone, for this account, and a second one does not start", async () => {
  expect(statSync(h.settings.socket).mode & 0o777).toBe(0o600);
  // Every listening socket of this process, over all addresses.
  const mine = new Set(readdirSync("/proc/self/fd").map((fd) => { try { return /socket:\[(\d+)\]/.exec(readlinkSync(`/proc/self/fd/${fd}`))?.[1]; } catch { return undefined; } }));
  const tcp = ["tcp", "tcp6"].flatMap((f) => readFileSync(`/proc/net/${f}`, "utf8").split("\n").slice(1).map((l) => l.trim().split(/\s+/)).filter((c) => c[3] === "0A" && mine.has(c[9]!)));
  expect(tcp).toEqual([]);
  expect(startService(h.settings, { store: h.behind.store })).rejects.toThrow("another service answers");
  // The port is there for tests alone, and even there only this host can reach it.
  const other = await startService({ ...h.settings, state: join(h.dir, "other") }, { store: h.behind.store, port: 0 });
  expect(other.url).toStartWith("http://127.0.0.1:");
  expect([(await fetch(`${other.url}/api/health`)).status, (await fetch(`${other.url}/api/health`, { headers: { "tailscale-user-login": LOGIN } })).status]).toEqual([403, 200]);
  await other.stop();
  expect(statSync(h.settings.socket).isSocket()).toBe(true);
  const file = join(h.dir, "no-socket");
  writeFileSync(file, "x");
  expect(startService({ ...h.settings, socket: file }, { store: h.behind.store })).rejects.toThrow("is no socket");
  expect(readFileSync(file, "utf8")).toBe("x");
});

test("G15 settings with a hole stop the start and are named; no setting makes it listen elsewhere", () => {
  const file = join(h.dir, "settings.json"), good = { socket: "/run/x/s", store: "/var/x", state: "/var/y", origin: ORIGIN, logins: { "Teacher@tailnet.invalid": "t-1" }, journal: "/var/z/journal" };
  const read = (s: object): unknown => { writeFileSync(file, JSON.stringify(s)); return readSettings(file); };
  expect(read(good)).toMatchObject({ effects: "off", zone: "Asia/Seoul", ont: "/usr/local/bin/ont", logins: { [LOGIN]: "t-1" } });
  for (const [wrong, named] of [[{ logins: {} }, "logins"], [{ origin: "http://x.invalid" }, "origin"], [{ origin: `${ORIGIN}/` }, "origin"], [{ effects: "some" }, "effects"], [{ journal: undefined }, "journal"], [{ unlocked: [] }, "unlocked"], [{ port: 8080 }, "port"], [{ hostname: "::" }, "hostname"], [{ socket: "s" }, "socket"], [{ zone: "Mars" }, "zone"]] as const) expect(() => read({ ...good, ...wrong })).toThrow(named);
  expect(Object.keys(serviceSettings.shape).filter((k) => /port|host|listen|bind/.test(k))).toEqual([]);
});

test("G16 a photo is kept once, by its digest and only when it is one; a press for one that is not there can be sent again", async () => {
  const digest = digestOf(JPEG), put = (name: string, bytes: Uint8Array): Promise<Response> => h.ask(`/api/photo/${name}`, { method: "PUT", body: bytes });
  const tie = pressSchema.parse({ do: "keep_photo", tap: "tap-photo-real", at: "2027-01-11T09:00:00Z", device: "phone", saw: {}, kind: "marked_sheet", student: PUPILS.rigel.key, digest });
  expect(await h.press(tie)).toMatchObject({ is: "refused", code: "file_missing" });
  const html = Buffer.from("<script>1</script>");
  expect([(await put("0".repeat(64), JPEG)).status, (await put(digestOf(html), html)).status, (await put("..", JPEG)).status]).toEqual([422, 422, 404]);
  expect([(await put(digest, JPEG)).status, (await put(digest, JPEG)).status]).toEqual([200, 200]);
  const file = join(h.settings.state, "photos", digest.slice(0, 2), digest);
  expect([readFileSync(file).equals(JPEG), statSync(file).mode & 0o777]).toEqual([true, 0o600]);
  expect((await h.press(tie)).is).toBe("kept");
  expect(h.behind.play.get("photo", digest)!.props["file"]).toBe(`${digest.slice(0, 2)}/${digest}`);
});

test("G17 what is not unlocked, and what waits for the PC, does not get into the queue", async () => {
  await h.press(complete(stepOf("tap-rec-altair"), () => ""));
  const save = complete(stepOf("tap-save-altair"), (id) => h.revision(id)), message = complete(stepOf("tap-msg-altair"), () => "");
  expect(await h.press(pressSchema.parse({ ...message, tap: "tap-msg-phone", device: "phone" }))).toMatchObject({ is: "refused", code: "ready_for_pc" });
  h.settings.effects = "off";
  await h.again();
  expect(await h.press(save)).toMatchObject({ is: "refused", code: "kind_locked" });
  expect(h.behind.play.fn("sql_effects_open", {})).toEqual([]);
  h.settings.effects = "on";
  await h.again();
  expect((await h.press(save)).is).toBe("kept");
  // What is locked again does not turn a save that is kept into one that was refused.
  h.settings.effects = "off";
  await h.again();
  expect(await h.press(save)).toMatchObject({ is: "kept", again: true });
  h.settings.effects = "on";
  await h.again();
});

test("G18 his look is the same on PC and phone, and a wrong one changes nothing", async () => {
  const look = async (): Promise<Record<string, unknown>> => (await (await h.ask("/api/settings")).json()) as Record<string, unknown>;
  expect(await look()).toMatchObject({ language: "en", text_px: 18 });
  expect((await h.ask("/api/settings", { method: "PUT", body: { language: "ko", text_px: 22 } })).status).toBe(200);
  expect((await h.ask("/api/settings", { method: "PUT", body: { text_px: 900 } })).status).toBe(422);
  await h.again();
  expect(await look()).toMatchObject({ language: "ko", text_px: 22, scene: "3d" });
});

test("each accepted or refused press writes one journal line with time, tap, kind, addr and 80-char UA, and no name or text", async () => {
  const spy = spyOn(console, "log").mockImplementation(() => {});
  try {
    const secret = "SECRET-PUPIL-NAME-TEXT";
    const uaLong = `Browser/${"u".repeat(100)}`;
    const okTap = "tap-log-ok-0001";
    const okRes = await h.ask("/api/press", { body: note(secret, okTap), headers: { "x-forwarded-for": "192.0.2.7", "user-agent": uaLong } });
    expect(okRes.status).toBe(200);
    // Refused because bad tap / invalid body carrying a secret string (and unknown lowercase `do`).
    const badRes = await h.ask("/api/press", { body: { tap: "bad tap!", do: "unknown_name", text: secret }, headers: { "x-forwarded-for": "192.0.2.8 secret", "user-agent": "Agent/1" } });
    expect(badRes.status).toBe(400);
    // Refused at gate (403).
    const deniedRes = await h.ask("/api/press", { body: note(secret, "tap-log-deny-01"), headers: { "tailscale-user-login": null, "x-forwarded-for": "192.0.2.9", "user-agent": "Other/2" } });
    expect(deniedRes.status).toBe(403);
    // Outbox logs one line per tap.
    const outRes = await h.ask("/api/outbox", { body: { taps: [note(secret, "tap-log-box-001"), note(secret, "tap-log-box-002")] }, headers: { "x-forwarded-for": "192.0.2.10", "user-agent": "Phone/3" } });
    expect(outRes.status).toBe(200);

    const joined = spy.mock.calls.map((c) => String(c[0])).join("\n");
    expect(joined).not.toContain(secret);
    expect(joined).not.toContain("unknown_name");
    const lines = spy.mock.calls.map((c) => JSON.parse(String(c[0])) as Record<string, unknown>).filter((l) => l["ev"] === "press");
    expect(lines.length).toBe(5);
    expect(lines[0]).toMatchObject({ ev: "press", tap: okTap, kind: "keep_note", result: "kept", addr: "192.0.2.7" });
    expect(String(lines[0]!["at"])).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
    expect(String(lines[0]!["ua"]).length).toBe(80);
    expect(String(lines[0]!["ua"])).not.toContain("\n");
    expect(lines[1]).toMatchObject({ ev: "press", tap: "-", kind: "-", result: "refused", code: "input_invalid", addr: "192.0.2.8", ua: "Agent/1" });
    expect(lines[2]).toMatchObject({ ev: "press", tap: "-", kind: "-", result: "refused", code: "forbidden", addr: "192.0.2.9", ua: "Other/2" });
    expect(lines[3]).toMatchObject({ ev: "press", tap: "tap-log-box-001", kind: "keep_note", addr: "192.0.2.10", ua: "Phone/3" });
    expect(lines[4]).toMatchObject({ ev: "press", tap: "tap-log-box-002", kind: "keep_note", addr: "192.0.2.10", ua: "Phone/3" });
  } finally {
    spy.mockRestore();
  }
});
