import { expect, test } from "bun:test";
import { HTTP_OF, type ServerEvent } from "../../contract/messages/api.ts";
import type { Press } from "../../contract/messages/press.ts";
import { madeUpDevice } from "../../contract/device/made-up.ts";
import { Desk } from "../desk.ts";
import { exampleOf } from "../faces.ts";
import { inventedBoard } from "../invented/make.ts";
import { Service, type Stream } from "../transport/http.ts";
import { InventedClass } from "../transport/invented.ts";

/** Bun has no EventSource: this one says nothing. */
const quiet = (): Stream => ({ onopen: null, onerror: null, onmessage: null, readyState: 1, close() {} });
/** The routes of the contract over the invented class, on a port of this test only. */
function served(line: { store: boolean }) {
  const c = new InventedClass(inventedBoard(), exampleOf);
  let settings: unknown = {};
  const server = Bun.serve({ port: 0, hostname: "127.0.0.1", async fetch(r) {
    const u = new URL(r.url), body = r.method === "GET" ? undefined : ((await r.json()) as { taps?: Press[] });
    const one = (p: Press) => (line.store ? c.answer(p) : { is: "not_kept" as const, tap: p.tap, retry_after_s: 1 });
    if (u.pathname === "/api/board") return Response.json(await c.board(Number(u.searchParams.get("part")) as 1 | 2));
    if (u.pathname.startsWith("/api/book/")) { const edition = decodeURIComponent(u.pathname.slice(10)); return Response.json({ edition, units: await c.book(edition) }); }
    if (u.pathname === "/api/press") { const a = one(body as unknown as Press); return Response.json(a, { status: HTTP_OF[a.is] }); }
    if (u.pathname === "/api/outbox") return Response.json({ answers: body!.taps!.map(one) });
    if (u.pathname === "/api/settings") { if (r.method === "PUT") settings = body; return Response.json(settings); }
    if (u.pathname === "/api/health") return Response.json({});
    return new Response("no", { status: 404 });
  } });
  return { c, server, service: new Service(`http://127.0.0.1:${server.port}`, "", quiet) };
}
const until = async (f: () => boolean): Promise<void> => { for (let i = 0; i < 300 && !f(); i++) await new Promise((r) => setTimeout(r, 10)); };

test("T1 the page works against the routes of the contract; a store that is away keeps the press waiting", async () => {
  const line = { store: false }, { server, service } = served(line);
  try {
    const desk = new Desk(service, madeUpDevice(), () => {});
    await desk.open();
    expect(desk.pupils().map((p) => p.count)).toEqual([4, 2, 1]);
    desk.take("attempt_item:lms:910000000005|5"); desk.press(desk.keys()[0]!);
    await new Promise((r) => setTimeout(r, 100));
    expect(desk.outbox.waiting.length).toBe(1);
    line.store = true; desk.outbox.wake();
    await until(() => desk.outbox.waiting.length === 0);
    expect([desk.outbox.waiting.length, [...desk.owns.values()].map((o) => o.how)]).toEqual([0, ["kept"]]);
    desk.change({ language: "ko" }); await new Promise((r) => setTimeout(r, 100));
    expect((await service.settings()).language).toBe("ko");
  } finally { await server.stop(true); }
}, 15_000);

test("T2 a new version waits until nothing is in his hand", async () => {
  const c = new InventedClass(inventedBoard(), exampleOf), desk = new Desk(c, madeUpDevice(), () => {});
  await desk.open();
  desk.take("attempt_item:lms:910000000005|5");
  desk.hear({ is: "reload", seq: 1, version: "2" } satisfies ServerEvent);
  expect(desk.mayReload).toBe(false);
  desk.drop();
  expect(desk.mayReload).toBe(true);
});

/** Streams that the test opens, breaks and speaks through. */
function streams() {
  const made: (Stream & { url: string; readyState: number; shut: boolean })[] = [];
  return { made, make: (url: string): Stream => { const s = { url, onopen: null, onerror: null, onmessage: null, readyState: 0, shut: false, close() { this.shut = true; } }; made.push(s); return s; } };
}
test("T3 a stream that the browser has given up is opened again from the last event; one that it still tries is left alone", async () => {
  const { made, make } = streams(), heard: number[] = [], lines: boolean[] = [], service = new Service("", "2027-01-11", make);
  const stop = service.events(2, 40, (e) => heard.push(e.seq), (here) => lines.push(here));
  expect(made[0]!.url).toBe("/api/events?part=2&day=2027-01-11&after=40");
  made[0]!.onopen!(); made[0]!.onmessage!({ data: JSON.stringify({ is: "health", seq: 47, store: "here", lms: "here" }) });
  made[0]!.readyState = 0; made[0]!.onerror!(); made[0]!.onopen!();
  expect([made.length, lines]).toEqual([1, [false, true]]);
  // The proxy answers 502 while the service is down: the browser never tries again.
  made[0]!.readyState = 2; made[0]!.onerror!();
  await until(() => made.length === 2);
  expect([made[1]!.url, made[0]!.shut, lines]).toEqual(["/api/events?part=2&day=2027-01-11&after=47", true, [false, true, false]]);
  made[1]!.onopen!();
  expect([heard, lines.at(-1)]).toEqual([[47], true]);
  stop(); made[1]!.readyState = 2; made[1]!.onerror?.();
  await new Promise((r) => setTimeout(r, 1100));
  expect(made.length).toBe(2);
});
