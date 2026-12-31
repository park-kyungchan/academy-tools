#!/usr/bin/env bun
/**
 * Real lesson days through the runner, up to the point where the effect would begin. Every kind is locked and stays so, and nothing is
 * written on the other side: three walls, each enough by itself.
 *   1. the setting `effects` is off, so no argument list of an effect can be built (contract O1);
 *   2. `begin` is always answered with no;
 *   3. an argument list with an approval, a word about an attempt or an abandoned one stops this program.
 *
 *   bun runner/try/days.ts --store=<copy of the store> --printer=<private file with "printer:<name>"> --out=<private directory> --on=<day>[,<day>...] [--papers=<private list of LMS numbers>] [--changed]
 *
 * On a day that is over everything is there already, so its plans end before the effect. `--changed` instead takes the first record of
 * each day with one more dot in its memo: that plan comes as far as `begin`, and no further.
 *
 * All that it reads is real: it goes to `--out` (0700) and never into the repository. The terminal shows codes and counts.
 */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { baseDigest } from "../../contract/effect/approval.ts";
import { EFFECT_RULES } from "../../contract/effect/rules.ts";
import { carryOut, type Run, type Told } from "../../contract/job/carry-out.ts";
import { drawn } from "../../contract/job/drawn.ts";
import { effectOf, jobOf } from "../../contract/job/registry.ts";
import { storeRef } from "../../contract/keys.ts";
import type { Press } from "../../contract/messages/press.ts";
import { contentNow } from "../../contract/store/content.ts";
import { approvalDigest, canonical } from "../../contract/effect/approval.ts";
import { fromPress } from "../../contract/store/from-press.ts";
import type { EffectKind, JobKindId } from "../../contract/vocabulary.ts";
import { runnerAnswers } from "../ask.ts";
import { programs } from "../calls.ts";
import { Facts, listen } from "../facts.ts";
import { Files } from "../files.ts";
import { Journal } from "../journal.ts";
import { Turns } from "../resources.ts";
import { Runner } from "../runner.ts";
import { Says } from "../says.ts";
import { OntStore } from "../store.ts";
import { draftByAsk } from "./by-ask.ts";

const { values: a } = parseArgs({ options: { store: { type: "string" }, printer: { type: "string" }, out: { type: "string" }, on: { type: "string" }, papers: { type: "string" }, changed: { type: "boolean" } } });
if (!a.store || !a.printer || !a.out || !a.on) { console.error("--store --printer --out --on"); process.exit(2); }
const repository = resolve(import.meta.dir, "../../../.."), out = resolve(a.out), dir = resolve(a.store);
if (out.startsWith(repository) || dir.startsWith("/var/lib")) { console.error("the output lies outside the repository, and the store is a copy"); process.exit(2); }
mkdirSync(out, { recursive: true, mode: 0o700 });

const plans = `/tmp/gang-a-days-${process.pid}`, state = join(out, `state-${process.pid}`), addresses = JSON.parse(readFileSync(a.printer, "utf8")) as Record<string, string>;
const store = new OntStore({ ont: "/usr/local/bin/ont", dir }), files = new Files(plans, join(state, "files"), { uid: 10000, gid: 10000 }), turns = new Turns(), says = new Says(join(state, "says"));
const asked: string[] = [], busy = { n: 0 }, real = programs({ edu_ops: "/usr/local/bin/edu-ops", drive_upload: "/nonexistent" }, `days-${process.pid}`);
const run: Run = async (program, argv, timeoutS) => {
  if (program !== "edu-ops" || argv.some((x) => /^--(approve|resolve|abandon|teacher-confirmed)/.test(x))) throw new Error("wall 3");
  for (;;) {
    const from = performance.now(), e = await real(program, argv, timeoutS), code = /"reasonCode":\s*"([a-z0-9_]+)"/.exec(e.stdout)?.[1] ?? "";
    asked.push(argv.slice(0, 2).filter((x) => /^[a-z-]+$/.test(x)).join(" "));
    console.log(`    ${asked.at(-1)} exit ${e.exit} ${code} ${Math.round(performance.now() - from)} ms`);
    if (code !== "owner_account_busy") return e;
    // A lesson or another worker has the account: it goes first.
    busy.n++; await Bun.sleep(15_000);
  }
};
const door = listen(new Facts({ store, files, run, turns, says, log: () => {}, now: Date.now, addresses, prints: () => new Set(), results: join(state, "results.json"), quiet: () => Promise.resolve() }), join(state, "s"), () => {}), ask = runnerAnswers(join(state, "s"));
const object = (type: string, key: string) => store.get(type, key), fn = (name: string, args: Record<string, unknown>) => store.fn(name, args);

/** As the service would write it into this copy: the role of the teacher, which the runner does not have. */
const asTeacher = (b: object): { status: string; code?: string; failed?: string[] } =>
  JSON.parse(Bun.spawnSync(["/usr/local/bin/ont", "--sql-store", dir, "action", "batch"], { stdin: Buffer.from(JSON.stringify({ domain: "academy_memory", ...b })), env: { PATH: process.env["PATH"] ?? "", ONT_ROLE: "academy" } }).stdout.toString()) as { status: string };

interface Shown { day: string; pupil: number; job: string; code?: string; stops?: string[]; told?: string; sameBase?: boolean | null; pressed?: string }
const shown: Shown[] = [], kept: string[] = [], whole: unknown[] = [];
async function one(day: string, pupil: number, id: JobKindId, input: Record<string, unknown>, edits: Record<string, unknown>): Promise<void> {
  const j = jobOf(id)!, m = await draftByAsk(j, input, edits, join(state, `view-${shown.length}`), ask, { object, fn }), line: Shown = { day, pupil, job: id };
  shown.push(line);
  if (m.is === "none") { line.code = `${m.name}: ${m.code}`; return; }
  const d = m.draft, x = effectOf(id, j.effects[0]!.kind), content = x.content.safeParse(d.content), at = files.dir(`day-${shown.length}`);
  line.stops = d.stops;
  whole.push({ ...line, draft: d, facts: m.facts });
  if (!content.success) { line.told = "the content does not fit"; return; }
  let told: Told | null = null;
  await turns.take("lms", () => carryOut(x, { subject: d.subject, thing: d.thing, day: d.day, recipient: d.recipient, content: content.data, base: baseDigest(d.base), lms: String(input["lms"] ?? ""), dir: at, plan: at, approve: "", settings: addresses, graded: (s) => object("sitting", s)?.props["grading"] === "graded" && Number(fn("sql_unmarked_in_sitting", { sitting: storeRef("sitting", s) })) === 0 }, {
    run, unlocked: new Set(), writeFile: (p, t) => files.write(p, t), readFile: (p) => files.read(p), place: (sha, to) => files.place(sha, to), tell: (t) => { told = t; return false; },
  }));
  files.remove(at);
  const t = told as Told | null;
  line.told = t ? t.name + ("code" in t ? ` ${t.code}` : "") : "nothing";
  line.sameBase = t?.name === "begin" ? t.base === baseDigest(d.base) : null;
  if (d.stops.length || m.press.do !== "approve_text") return;
  // His press into the copy, so that the runner has something locked in its queue.
  const now = `${new Date().toISOString().slice(0, 19)}Z`, tap = `tap-days-${process.pid}-${shown.length}`, { sees, ...bare } = m.press, revision = (k: string) => object(k.slice(0, k.indexOf(":")), k.slice(k.indexOf(":") + 1))?.revision ?? "";
  const p = { ...bare, tap, device: "pc", at: now, base: baseDigest(d.base), saw: Object.fromEntries(sees.map((k) => [k, revision(k)])), decided: { proposal_by: "nobody", seen: [], options: ["save"], blind: false, on_paper_first: false } } as unknown as Extract<Press, { do: "approve_text" }>;
  p.digest = approvalDigest({ ...p, thing: "" });
  if (canonical(contentNow(p, object)) !== canonical(p.content)) { line.pressed = "text_not_shown"; return; }
  const made = fromPress(p, { teacher: String(teacher), now, find: object, was: () => null, ask: fn, shown: () => null, there: () => null, ruleOf: (k) => EFFECT_RULES[k as EffectKind], draft: () => drawn(j, m.input, m.facts, m.edits) });
  if (!made.ok) { line.pressed = made.code; return; }
  const r = asTeacher(made.batch);
  line.pressed = r.status === "ok" ? "kept" : r.failed?.[0] ?? r.code ?? r.status;
  if (r.status === "ok") kept.push(`e-${tap}`);
}
/** Keys of a type, from the copy itself. */
function keysOf(type: string): string[] {
  const r = JSON.parse(Bun.spawnSync(["/usr/local/bin/ont", "--sql-store", dir, "search"], { stdin: Buffer.from(JSON.stringify({ object_type: type, limit: 100 })), env: { PATH: process.env["PATH"] ?? "", ONT_ROLE: "academy_runner" } }).stdout.toString()) as { result?: { objects?: { id: { native_key: string } }[] } };
  return (r.result?.objects ?? []).map((o) => o.id.native_key);
}
const teacher = keysOf("teacher")[0], pupils = keysOf("student").sort();
let failed = "";
try {
  console.log(`${pupils.length} pupils in the copy`);
  for (const day of a.on.split(",")) for (const [n, key] of pupils.entries()) {
    const lms = String(object("student", key)?.props["student_id"] ?? "");
    if (!lms || !object("lesson_record", `${key}|${day}`)) continue;
    console.log(`${day} pupil ${n + 1}`);
    const who = { student: key, lms, day };
    if (a.changed) { await one(day, n + 1, "daily_record", { ...who, first_day: false }, { lessonMemo: `${String(object("lesson_record", `${key}|${day}`)!.props["lesson_memo"] ?? "")} .` }); break; }
    await one(day, n + 1, "daily_record", { ...who, first_day: false }, {});
    await one(day, n + 1, "study_report", { ...who, sittings: [] }, { total: "A" });
    await one(day, n + 1, "alimtalk", who, {});
  }
  // The sheets of real papers, through the renderer on the PC; the paper objects of the copy have no numbers of the LMS yet.
  for (const [n, no] of (a.papers ? JSON.parse(readFileSync(a.papers, "utf8")) as string[] : []).entries()) {
    const key = `c-days-${n}`, with_ = new Facts({ store: { get: (t: string, k: string) => (t === "paper" && k === key ? { key, revision: "r", props: { lms_paper_no: no, title: "Trial" } } : object(t, k)) } as never, files, run, turns, says, log: () => {}, now: Date.now, addresses, prints: () => new Set(), results: join(state, "results.json"), quiet: () => Promise.resolve() });
    for (const subject of ["class:trial", "teacher:trial"]) {
      const f = (await with_.answer({ ask: "others", job: "print", input: { subject, thing: key } })) as { files?: { role: string; pages: number; answers?: string }[]; printers?: unknown[] };
      console.log(`  print for ${subject}: ${(f.files ?? []).map((x) => `${x.role} ${x.pages}${x.answers ? ` ${x.answers}` : ""}`).join(", ") || "no file"}; ${f.printers?.length ?? 0} printers`);
    }
  }
  // The runner itself over the same store: what he pressed waits in sight, and nothing is called.
  const before = asked.length;
  Journal.first(join(state, "journal"), Date.now);
  const journal = new Journal(join(state, "journal"), Date.now), log: string[] = [], runner = new Runner({ store, journal, presses: { read: () => [{ at: "2000-01-01T00:00:00Z", is: "new" }], by: () => "" }, files, run, turns, says, log: (w) => { log.push(w); }, now: Date.now, pause: Bun.sleep, settings: { effects: "off", addresses, row_every_s: 900 }, announced: join(state, "restored") });
  for (const end = Date.now() + 10_000; Date.now() < end;) await Bun.sleep(await runner.round());
  const states = kept.map((k) => String(object("effect", k)?.props["state"]));
  console.log(`runner, all kinds locked: ${kept.length} pressed, states ${[...new Set(states)].join(" ") || "none"}, ${asked.length - before} calls, says ${readFileSync(join(state, "says"), "utf8").match(/kind_locked/g)?.length ?? 0} locked`);
  journal.close();
} catch (e) { failed = e instanceof Error ? e.message.slice(0, 100) : "failed"; }
await door.stop();
rmSync(plans, { recursive: true, force: true });
rmSync(state, { recursive: true, force: true });
writeFileSync(join(out, "days.json"), JSON.stringify(whole, null, 1), { mode: 0o600 });
const count = new Map<string, number>();
for (const l of shown) { const k = `${l.job}: ${l.code ?? `stops ${l.stops?.join(" ") || "none"}; to the effect: ${l.told}${l.sameBase === null || l.sameBase === undefined ? "" : l.sameBase ? ", same base" : ", OTHER BASE"}${l.pressed ? `; press ${l.pressed}` : ""}`}`; count.set(k, (count.get(k) ?? 0) + 1); }
for (const [k, n] of count) console.log(`${n} x ${k}`);
console.log(`${asked.length} calls of edu-ops, ${busy.n} times busy, 0 with an approval${failed ? `; ENDED EARLY: ${failed}` : ""}`);
process.exit(failed ? 1 : 0);
