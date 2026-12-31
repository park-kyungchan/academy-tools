import { expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { canonical } from "../../contract/canonical.ts";
import { TODAY } from "../../contract/invented/class.ts";
import { DAY, DAY_END, timeAt } from "../../contract/invented/day.ts";
import { complete, play, type PlayStore } from "../../contract/invented/play.ts";
import { effectKey } from "../../contract/keys.ts";
import type { Press } from "../../contract/messages/press.ts";
import type { Board } from "../../contract/messages/api.ts";
import { photoPath } from "../photos.ts";
import { engineIsHere, House, memory, real, shownOf, until, type Behind } from "./house.ts";

/** The invented day over HTTP: his presses through the service, the runner's steps past it, straight into the store. */
async function walk(h: House): Promise<string[]> {
  const wrong: string[] = [], morning = new Map<string, string>(), after = new Map<string, string>(), sent = new Map<string, Press>();
  const holds = (then: Readonly<Record<string, Readonly<Record<string, unknown>>>>): boolean => Object.entries(then).every(([id, props]) => Object.entries(props).every(([k, v]) => canonical(h.behind.play.get(id.slice(0, id.indexOf(":")), id.slice(id.indexOf(":") + 1))?.props[k] ?? null) === canonical(v)));
  for (const s of DAY) if (s.by === "teacher") for (const id of s.sees) if (!morning.has(id)) morning.set(id, h.revision(id));
  // The day names a photo by an invented digest, for which no bytes exist; so its file is laid down by hand.
  for (const s of DAY) if (s.by === "teacher" && s.press.do === "keep_photo") { const f = photoPath(join(h.settings.state, "photos"), (s.press.digest ?? "")); mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, "x"); }
  const near = await h.page(1).come(), far = await h.page(2).come(), away = await h.page(1).come();
  const check = (why: string, then: Readonly<Record<string, Readonly<Record<string, unknown>>>> = {}): void => {
    for (const [id, props] of Object.entries(then)) {
      const o = h.behind.play.get(id.slice(0, id.indexOf(":")), id.slice(id.indexOf(":") + 1));
      for (const [k, v] of Object.entries(props)) if (o?.props[k] === undefined || canonical(o.props[k]) !== canonical(v)) wrong.push(`${why}: ${id}.${k} is ${JSON.stringify(o?.props[k])}`);
    }
  };
  for (const [i, s] of DAY.entries()) {
    h.min = s.min;
    if (i === 20) await away.leave();
    if (i === 60) await away.come();
    if (s.by !== "teacher") {
      // The rules that propose the service registers and stops itself (contract R47).
      if ("keeps" in s && ["register_rule", "stop_rule"].includes(s.keeps.action_type)) { await until(s.why, () => holds(s.then ?? {})).catch((e: unknown) => wrong.push(String(e))); continue; }
      // The runner has a request id for each of its steps; `play` counts only the steps it was given.
      const store: PlayStore = { ...h.behind.play, batch: (b, now) => h.behind.play.batch({ ...b, request_id: `${b.request_id}-${i}` }, now), get: (t, k) => h.behind.play.get(t, k), was: (t, k, r) => h.behind.play.was(t, k, r), fn: (n, a) => h.behind.play.fn(n, a), corrected: (d) => h.behind.play.corrected(d) };
      for (const p of play(store, [s])) wrong.push(...p.wrong.map((w) => `${p.why}: ${w}`));
      continue;
    }
    const p = sent.get(s.press.tap) ?? complete(s, (id) => (typeof s.old === "string" ? after.get(`${s.old} ${id}`)! : s.old ? morning.get(id)! : h.revision(id)));
    sent.set(p.tap, p);
    const a = await h.press(p), got = "code" in a ? a.code : undefined;
    if (a.is !== s.gives.is || got !== s.gives.code) wrong.push(`${s.why}: ${a.is} ${got ?? ""}`);
    if (s.gives.again !== undefined && !(a.is === "kept" && a.again === s.gives.again)) wrong.push(`${s.why}: again is not ${s.gives.again}`);
    check(s.why, s.then);
    // A page that slept since this press names what stood there right after it.
    for (const x of DAY) if (x.by === "teacher" && x.old === p.tap) for (const id of x.sees) after.set(`${p.tap} ${id}`, h.revision(id));
  }
  const ends = Object.fromEntries(Object.keys(DAY_END).map((t) => [t, h.behind.play.get("effect", effectKey(t))?.props["state"]]));
  if (canonical(ends) !== canonical({ ...DAY_END })) wrong.push(`effects end ${JSON.stringify(ends)}`);
  // What the pages were told, step by step, is what a page that comes now would read, and what the store itself says.
  const truth = (part: 1 | 2): string => shownOf(h.behind.play.fn("sql_board", { students: (h.behind.play.fn("sql_lesson_part", { today: TODAY, weekday: "mon" }) as { student: string; part: number }[]).filter((p) => p.part === part).map((p) => p.student), today: TODAY, recent: "2027-01-04" }) as Board["rows"]);
  for (const [name, page] of Object.entries({ near, far, away })) {
    await until(`${name} shows the end of the day`, () => page.shown === truth(page.part)).catch((e: unknown) => wrong.push(String(e)));
    await until(`${name} knows how every effect ended`, () => Object.entries(DAY_END).every(([t, end]) => page.effects.get(effectKey(t))?.state === end)).catch(() => {
      // One that began and ended between two beats was never open for this page; none may be left standing as open.
      for (const [t, end] of Object.entries(DAY_END)) { const l = page.effects.get(effectKey(t)); if (l && l.state !== end) wrong.push(`${name}: ${t} still looks ${l.state}`); }
    });
    if (shownOf((await h.board(page.part)).rows) !== truth(page.part)) wrong.push(`${name}: the board in memory is not the store's`);
  }
  if (away.got.filter((e) => e.is === "board").length !== 1) wrong.push("the page that came back got more than what it missed");
  return wrong;
}

const day = (make: (h: House) => Behind) => async (): Promise<void> => {
  const h = await new House(make).open();
  try { expect(await walk(h)).toEqual([]); } finally { await h.close(); }
};
test("G1 the invented lesson day over HTTP and events comes to its expected end", day((h) => memory(h.clock, undefined, true)), 60_000);
test.skipIf(!engineIsHere())("G1 the same day against the real engine", day((h) => real(h.clock, h.dir, undefined, true)), 300_000);
