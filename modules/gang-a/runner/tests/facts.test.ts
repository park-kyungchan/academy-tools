/** What the service may ask through the socket, and that it can change nothing by it. */
import { afterAll, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { answer, modes } from "../../contract/fake/edu-ops.ts";
import { baseDigest } from "../../contract/effect/approval.ts";
import { PUPILS, TODAY } from "../../contract/invented/class.ts";
import { jobOf, JOBS } from "../../contract/job/registry.ts";
import { isUnbuilt } from "../../contract/job/unbuilt.ts";
import { scratch, sweep } from "../../contract/job/scratch.ts";
import { describeOp, OP_IDS } from "../../contract/ops/table.ts";
import { Rig } from "../../contract/tests/rig.ts";
import { runnerAnswers } from "../ask.ts";
import { Facts, listen } from "../facts.ts";
import { Files } from "../files.ts";
import { Pictures } from "../pictures.ts";
import { Turns } from "../resources.ts";
import { Says } from "../says.ts";
import { House } from "./house.ts";
import { draftByAsk } from "../try/by-ask.ts";
import { of, row, SECRET } from "./presses.ts";

// The disk is written for each line of a journal, and a checking host may be slow.
setDefaultTimeout(120_000);
afterAll(sweep);
function door(r = new Rig(), more: { busy?: string; addresses?: Record<string, string>; /** The items of a paper are known to the LMS alone. */ bare?: boolean } = {}) {
  const files = new Files(scratch("plans"), join(scratch("state"), "files")), socket = join(scratch("sock"), "s"), asked: string[] = [], log: string[] = [], turns = new Turns();
  const get = (t: string, k: string) => { const o = r.store.get(t, k); return o && t === "paper" && more.bare ? { ...o, props: { ...o.props, items: [] } } : o; };
  const facts = new Facts({
    store: { batch: (b) => r.store.batch(b, r.time()), get, fn: (n, a) => r.store.fn(n, a), read: (reads) => reads.map((x) => ({ ok: true, value: x.op === "get" ? get(x.type, x.key) : r.store.fn(x.name, x.parameters) })), corrected: () => false, knows: () => true, any: () => true }, files, turns, says: new Says(), log: (w, s) => { log.push(JSON.stringify([w, s])); }, now: () => Date.now(), addresses: more.addresses ?? r.settings, prints: () => new Set(more.busy ? [more.busy] : []), results: join(scratch("results"), "r"), quiet: () => Promise.resolve(),
    run: (_p, argv) => { asked.push(argv.slice(0, 2).join(" ")); return Promise.resolve({ ...answer(argv, r.world, modes(r.mode)), stderr: "" }); },
  });
  const open = listen(facts, socket, () => {});
  return { r, files, facts, socket, asked, log, turns, ask: runnerAnswers(socket), stop: open.stop };
}
async function draft(d: ReturnType<typeof door>, id: Parameters<typeof jobOf>[0], input: unknown, edits: unknown) {
  const m = await draftByAsk(jobOf(id)!, input, edits, join(scratch("service"), "view-abc123"), d.ask, { object: (t, k) => d.r.store.get(t, k), fn: (n, a) => d.r.store.fn(n, a) as unknown });
  if (m.is !== "draft") throw new Error(`${m.name} ${m.code}`);
  return { ...m, made: m.draft };
}

test("F1 a draft through the socket is the draft of the contract's own rig, texts and files included", async () => {
  const d = door();
  d.r.send({ do: "write_record", tap: "tap-facts-w", device: "pc", student: PUPILS.vega.key, day: TODAY, text: { progress: SECRET, homework: "", lesson_memo: "", attendance: "Y" } } as never);
  const a = await draft(d, "daily_record", { ...of("vega"), first_day: false }, {}), b = await d.r.draft("daily_record", { ...of("vega"), first_day: false }, {});
  expect([a.made.content, baseDigest(a.made.base), a.made.stops]).toEqual([b.d.content as never, baseDigest(b.d.base), b.d.stops]);
  d.r.world.rows[`${PUPILS.vega.lms}|${TODAY}`] = row;
  const s = await draft(d, "study_report", { ...of("vega"), sittings: [] }, { total: "A" }), t = await d.r.draft("study_report", { ...of("vega"), sittings: [] }, { total: "A" });
  expect([s.made.content, s.made.stops]).toEqual([t.d.content as never, t.d.stops]);
  expect(s.made.stops).toEqual([]);
  expect(d.log.join("\n")).not.toContain(SECRET);
  await d.stop();
  expect([existsSync(d.socket), readdirSync(d.files.plans)]).toEqual([false, []]);
});

test("F1a the lasting memo of a pupil is not among the facts of a draft, which a trial writes to a file", async () => {
  const memo = "an invented lasting memo", d = door();
  d.r.world.rows[`${PUPILS.vega.lms}|${TODAY}`] = row;
  let sent = 0;
  // The answer as edu-ops gives it when a course has a memo; the invented world has none.
  const ask: typeof d.ask = { ...d.ask, ask: async (c) => {
    const o = await d.ask.ask(c);
    if (o?.is !== "ok" || !JSON.stringify(c).includes("dailyrecord.get")) return o;
    sent += 1;
    return { ...o, data: { ...(o.data as object), studentMemo: { courses: [{ value: memo }] } } } as typeof o;
  } };
  const m = await draftByAsk(jobOf("study_report")!, { ...of("vega"), sittings: [] }, { total: "A" }, join(scratch("service"), "view-memo"), ask, { object: (t, k) => d.r.store.get(t, k), fn: (n, a) => d.r.store.fn(n, a) as unknown });
  expect([m.is, sent, JSON.stringify(m).includes(memo)]).toEqual(["draft", 1, false]);
  await d.stop();
});

test("F2 nothing that changes anything can be asked, whoever asks", async () => {
  const d = door(), raw = (q: unknown) => fetch("http://runner/", { unix: d.socket, method: "POST", body: JSON.stringify(q) } as RequestInit).then((r) => r.json());
  // The one exception is named: it reads a file of ours (R27).
  for (const op of OP_IDS.filter((id) => !["read", "render"].includes(describeOp(id).class) && id !== "dailyrecord.check")) expect(await raw({ ask: "op", view: "v", op, input: {}, paths: [], files: {} })).toEqual({ is: "refused", code: "not_yours" });
  for (const bad of [{ ask: "op", view: "../x", op: "read.roster", input: {}, paths: [], files: {} }, { ask: "op", view: "v", op: "read.roster", input: {}, paths: [], files: { "../x": "y" } }, { ask: "op", view: "v", op: "dailyrecord.erase", input: {}, paths: [], files: {} }, { ask: "op", view: "v", op: "read.roster", input: { out: "../x" }, paths: ["out"], files: {} }, { ask: "op", view: "v", op: "dailyrecord.reconcile", input: { plan: "/etc/passwd" }, paths: [], files: {} }, "x"])
    expect(await raw(bad)).toEqual({ is: "refused", code: "input_invalid" });
  expect(d.asked).toEqual([]);
  expect(statSync(d.socket).mode & 0o777).toBe(0o600);
  await d.stop();
});

test("F2 what only looks is one by its name, has no effect, settles nothing and writes no plan; it takes no turn of the LMS", async () => {
  expect(OP_IDS.filter((id) => describeOp(id).looks)).toEqual(["dailyrecord.check"]);
  for (const id of OP_IDS.filter((id) => describeOp(id).looks)) expect([describeOp(id).effect, /reconcile|plan|apply|save|send|resolve/.test(id)]).toEqual([null, false]);
  const d = door();
  void d.turns.take("lms", () => Bun.sleep(2000));
  const from = performance.now();
  const o = await d.facts.answer({ ask: "op", view: "v", op: "dailyrecord.check", input: { file: "fields.json" }, paths: ["file"], files: { "fields.json": JSON.stringify({ progress: "- x" }) } });
  expect([(o as { is: string }).is, performance.now() - from < 1500, d.asked]).toEqual(["ok", true, ["dailyrecord check"]]);
  await d.stop();
});

test("F3 no runner is no answer, and one that says nothing for long is none either", async () => {
  const gone = runnerAnswers(join(scratch("sock"), "nobody"));
  expect([await gone.ask({ op: "read.roster", input: {} }), await gone.others("print", {})]).toEqual([null, {}]);
  const d = door();
  void d.turns.take("lms", () => Bun.sleep(400));
  expect(await runnerAnswers(d.socket, 100).ask({ op: "dailyrecord.get", input: { student: PUPILS.vega.lms, day: TODAY } })).toBeNull();
  await d.stop();
});

test("F4 a reading waits for the whole effect that is on its way, its last look before the call too", async () => {
  const h = new House(), order: string[] = [], d = door(h.rig);
  await h.press("study_report", "tap-turn-1"); h.start();
  (h.runner.p as { turns: Turns }).turns = d.turns;
  let asked: Promise<unknown> = Promise.resolve();
  h.before = async (argv) => { order.push(argv.join(" ").split(" --")[0]!); if (argv[1] === "plan") { asked = d.facts.answer({ ask: "op", view: "v", op: "dailyrecord.get", input: { student: PUPILS.altair.lms, day: TODAY }, paths: [], files: {} }).then(() => order.push("the reading")); await Bun.sleep(20); } };
  await h.live(20); await asked;
  expect(order.map((x) => x.replace(/ \d+$/, ""))).toEqual(["dailyrecord get", "studyreport plan", "assessments", "studyreport save", "the reading"]);
  await d.stop();
});

test("F5 a print gets its sheets rendered once and kept by digest; the answers only in his own copy", async () => {
  const h = new House();
  await h.press("clinic", "tap-sheet-1", "mira"); h.start(); await h.live(60);
  const d = door(h.rig, { busy: "printer:window", bare: true }), paper = "c-tap-sheet-1-c";
  const pupil = { subject: PUPILS.mira.key, student: PUPILS.mira.key, day: TODAY, thing: paper, paper };
  type F = { files: { role: string; sha256: string; answers?: string }[]; printers: unknown };
  const one = (await d.ask.others("print", pupil)) as unknown as F, again = (await d.ask.others("print", pupil)) as unknown as F;
  expect(one.files.map((f) => f.role)).toEqual(["student"]);
  expect([again.files[0]!.sha256, d.asked]).toEqual([one.files[0]!.sha256, ["pdf merge"]]);
  expect(d.files.has(one.files[0]!.sha256)).toBe(true);
  expect(one.printers).toEqual([{ name: "bench", state: "ready" }, { name: "window", state: "busy" }]);
  const group = (await d.ask.others("print", { subject: "class:one", day: TODAY, thing: paper })) as unknown as F, his = (await d.ask.others("print", { subject: "teacher:t-1", day: TODAY, thing: paper })) as unknown as F;
  expect([group.files.map((f) => f.role), his.files.map((f) => [f.role, f.answers])]).toEqual([["student"], [["answer", "known"]]]);
  // The draft of the contract takes them as they are: on for the class, and a pupil's packet could not hold them.
  expect((await draft(d, "print", { subject: "class:one", day: TODAY, thing: paper }, { printer: "bench" })).made.stops).toEqual([]);
  expect(((await d.ask.others("print", { ...pupil, paper: "c-nobody", thing: "c-nobody" })) as unknown as F).files).toEqual([]);
  expect(await d.ask.others("alimtalk", {})).toEqual({});
  await d.stop();
});

test("F6 the rest of a print is one new file with the pages that did not come out", async () => {
  if (!Bun.which("pdfseparate") || !Bun.which("pdfunite") || !Bun.which("pdfinfo")) return;
  const h = new House(), dir = scratch("real"), name = "sheets.pdf";
  writeFileSync(join(dir, name), blank(6));
  const { digestOf } = await import("../files.ts"), sha256 = digestOf(join(dir, name));
  h.rig.files.set(sha256, join(dir, name));
  // The false printer counts by its own mark, so the plan is answered for this file by hand.
  expect((await h.rig.press("print", "tap-rest-1", { subject: "class:one", day: TODAY, thing: "t" }, { printer: "bench" }, { files: [{ name, sha256, pages: 6, role: "student" }], printers: [{ name: "bench", state: "ready" }] })).is).toBe("kept");
  h.start(); h.rig.move("tap-rest-1", { name: "turn" });
  h.rig.move("tap-rest-1", { name: "begin", plan: { digest: h.effect("tap-rest-1").digest, base: h.effect("tap-rest-1").base, revisions: {} }, dir: "/tmp/x" }); h.rig.move("tap-rest-1", { name: "unclear", code: "print_incomplete" });
  // Only once the printer has ended is he asked for the sheets (contract R51).
  h.rig.move("tap-rest-1", { name: "cannot_tell", why: "how_many_sheets" });
  expect(h.count("tap-rest-1", 1)).toBe("kept");
  const d = door(h.rig);
  d.files.keep(join(dir, name));
  const f = (await d.ask.others("print", { subject: "class:one", day: TODAY, thing: "t", rest_of: "e-tap-rest-1" }))["files"] as { sha256: string; pages: number }[];
  expect(f.map((x) => x.pages)).toEqual([4]);
  expect(Bun.spawnSync(["pdfinfo", d.files.path(f[0]!.sha256)]).stdout.toString()).toMatch(/Pages:\s+4\n/);
  expect((await draft(d, "print", { subject: "class:one", day: TODAY, thing: "t", rest_of: "e-tap-rest-1" }, { printer: "bench" })).made.stops).toEqual([]);
  await d.stop();
});

test("F7 every reading and rendering that a job names can be asked", () => {
  const asks = JOBS.filter((j) => !isUnbuilt(j)).flatMap((j) => j.reads(j.fixtures.ok.input, "/tmp/x", j.fixtures.ok.edits)).flatMap((r) => (r.from === "op" && typeof r.call !== "function" ? [r.call.op] : []));
  expect(asks.length).toBeGreaterThan(4);
  expect(asks.filter((op) => !["read", "render"].includes(describeOp(op).class))).toEqual([]);
});

test("Pictures fetches cards only from configured hosts with identity encoding and decompress:false, refusing encoded answers", async () => {
  const PNG = Buffer.concat([Buffer.from("\x89PNG\r\n\x1a\n", "latin1"), Buffer.from("card")]);
  const make = (cardUrl: string, opts: { cardHosts?: string[]; enc?: string; body?: Uint8Array } = {}) => {
    const files = new Files(scratch("pic-plans"), join(scratch("pic-state"), "files"));
    const calls: { url: string; init?: RequestInit }[] = [];
    const pics = new Pictures({
      files,
      ask: () => Promise.resolve({ is: "ok", data: { items: [{ lectureKey: "1001", cardUrl }] } }),
      ...(opts.cardHosts ? { cardHosts: opts.cardHosts } : {}),
      fetch: (url, init) => {
        calls.push({ url, ...(init ? { init } : {}) });
        const headers: Record<string, string> = { "content-type": "image/png" };
        if (opts.enc) headers["content-encoding"] = opts.enc;
        return Promise.resolve(new Response((opts.body ?? PNG) as Uint8Array<ArrayBuffer>, { status: 200, headers }));
      },
    });
    return { pics, calls };
  };

  // Default host (`storage.studyq.net`) succeeds and sends `accept-encoding: identity` + `decompress: false`.
  const good = make("https://storage.studyq.net/data/contents/exam/1001-examcard-obj.png");
  const got = await good.pics.card("1001");
  expect(got instanceof Uint8Array).toBe(true);
  expect(good.calls.length).toBe(1);
  expect(new Headers(good.calls[0]!.init?.headers).get("accept-encoding")).toBe("identity");
  expect((good.calls[0]!.init as { decompress?: boolean })?.decompress).toBe(false);

  // Disallowed hosts, non-https, port, or userinfo are refused before calling fetch.
  for (const url of [
    "https://evil.invalid/1001.png",
    "https://storage.studyq.net.evil.invalid/1001.png",
    "http://storage.studyq.net/1001.png",
    "https://storage.studyq.net:8443/1001.png",
    "https://user:pass@storage.studyq.net/1001.png",
  ]) {
    const bad = make(url);
    expect(await bad.pics.card("1001")).toEqual({ is: "refused", code: "file_missing" });
    expect(bad.calls.length).toBe(0);
  }

  // Custom host list replaces the default.
  const customOk = make("https://cards.example.invalid/1001.png", { cardHosts: ["cards.example.invalid"] });
  expect((await customOk.pics.card("1001")) instanceof Uint8Array).toBe(true);
  const customNo = make("https://storage.studyq.net/1001.png", { cardHosts: ["cards.example.invalid"] });
  expect(await customNo.pics.card("1001")).toEqual({ is: "refused", code: "file_missing" });
  expect(customNo.calls.length).toBe(0);

  // Encoded responses (`br`, `gzip`) are refused even with PNG magic bytes.
  for (const enc of ["br", "gzip"]) {
    const encRes = make("https://storage.studyq.net/1001.png", { enc });
    expect(await encRes.pics.card("1001")).toEqual({ is: "refused", code: "file_missing" });
    expect(encRes.calls.length).toBe(1);
  }
});

/** An empty PDF of so many pages, small and real. */
function blank(pages: number): string {
  const kids = Array.from({ length: pages }, (_, i) => `${i + 3} 0 R`).join(" "), objects = [`<</Type/Catalog/Pages 2 0 R>>`, `<</Type/Pages/Kids[${kids}]/Count ${pages}>>`, ...Array.from({ length: pages }, () => `<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>`)];
  let body = "%PDF-1.4\n"; const at: number[] = [];
  objects.forEach((o, i) => { at.push(body.length); body += `${i + 1} 0 obj${o}endobj\n`; });
  const x = body.length;
  return `${body}xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${at.map((n) => `${String(n).padStart(10, "0")} 00000 n \n`).join("")}trailer<</Size ${objects.length + 1}/Root 1 0 R>>\nstartxref\n${x}\n%%EOF\n`;
}
