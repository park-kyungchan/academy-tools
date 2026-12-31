/**
 * What every job must hold, tried on its own four fixtures. A lane that adds or changes a job runs this and
 * nothing else has to be known: `expect(await conform(job)).toEqual([])`.
 */
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { baseDigest, canonical } from "../effect/approval.ts";
import { traceFits } from "../effect/trace.ts";
import type { EffectState } from "../effect/states.ts";
import { answer, emptyWorld, modes, type World } from "../fake/edu-ops.ts";
import { complete, NOTHING_READ } from "../invented/play.ts";
import { TEACHER, TODAY } from "../invented/class.ts";
import { timeAt, type PlannedPress } from "../invented/day.ts";
import { BLOCKS_A_PAGE, view as viewSchema, type View } from "../messages/api.ts";
import { writesOver } from "../messages/saw.ts";
import { answerTo, fromPress } from "../store/from-press.ts";
import type { MemoryStore } from "../store/memory.ts";
import { EFFECT_KINDS } from "../vocabulary.ts";
import { WORDS } from "../words.ts";
import { EFFECT_RULES } from "../effect/rules.ts";
import { carryOut, lookAgain, type Told, type Tools } from "./carry-out.ts";
import { draftOf, drawn } from "./drawn.ts";
import { FIXTURE_NAMES, type Draft, type JobKind, type Sending } from "./kind.ts";
import { toWhom } from "./parts.ts";
import { scratch } from "./scratch.ts";

const DECIDED = { proposal_by: "nobody" as const, seen: [], options: ["save"], blind: false, on_paper_first: false };
export const SETTINGS = { "printer:bench": "192.0.2.10", "printer:window": "192.0.2.11", today: TODAY };

/** An invented file of so many pages. The digest is the one that a draft would show him. */
export function inventedPdf(dir: string, name: string, pages: number): { name: string; sha256: string; pages: number } {
  const body = `%PDF-1.4 invented ${name} pages=${pages}`;
  writeFileSync(join(dir, name), body);
  return { name, sha256: createHash("sha256").update(body).digest("hex"), pages };
}
/** The tools of the runner, over the false edu-ops in this process. `told` is what the runner would have kept; `files` is where the service keeps its files, by digest. */
export function fakeTools(world: World, mode: string, told: Told[], files: ReadonlyMap<string, string> = new Map()): Tools {
  return {
    run: (_program, argv) => Promise.resolve({ ...answer(argv, world, modes(mode)), stderr: "" }), tell: (t) => { told.push(t); return true; }, unlocked: new Set(EFFECT_KINDS),
    writeFile: (p, t) => writeFileSync(p, t), readFile: (p) => readFileSync(p, "utf8"),
    place: (sha256, to) => {
      const from = files.get(sha256);
      if (!from || !existsSync(from) || createHash("sha256").update(readFileSync(from)).digest("hex") !== sha256) return false;
      copyFileSync(from, to);
      return true;
    },
  };
}
const ENDS: Partial<Record<Told["name"], EffectState>> = { confirm: "confirmed", there_already: "confirmed", refuse: "refused", unclear: "uncertain", no_row: "waiting", busy: "queued", not_begun: "queued" };

type Path = readonly (string | number)[];
/** Every value of a content with the place it stands at, and every list, whose length and order he approves too. */
function* placesIn(v: unknown, at: Path = []): Generator<{ at: Path; value: unknown }> {
  if (Array.isArray(v)) { yield { at, value: v }; for (const [i, x] of v.entries()) yield* placesIn(x, [...at, i]); }
  else if (typeof v === "object" && v !== null) for (const [k, x] of Object.entries(v)) yield* placesIn(x, [...at, k]);
  else if (v !== undefined) yield { at, value: v };
}
/** Other values for the same place. A text is changed at its beginning, in its middle and at its end: a view that cuts it shows only some of these. */
function others(v: unknown): unknown[] {
  if (Array.isArray(v)) return v.length ? [v.slice(1), v.slice(0, -1), ...(v.length > 1 && canonical(v) !== canonical([...v].reverse()) ? [[...v].reverse()] : [])] : [];
  if (typeof v === "string") { const half = Math.floor(v.length / 2); return [`~${v}`, `${v.slice(0, half)}~${v.slice(half)}`, `${v}~`]; }
  return typeof v === "number" ? [v + 1] : typeof v === "boolean" ? [!v] : [];
}
function withOther<T>(whole: T, at: Path, value: unknown): T {
  const copy = structuredClone(whole);
  let o = copy as Record<string | number, unknown>;
  for (const k of at.slice(0, -1)) o = o[k] as Record<string | number, unknown>;
  o[at.at(-1)!] = value;
  return copy;
}
/** What his eye meets: the word and the texts of each block, without keys, fields and limits. */
const inSight = (v: View): string => canonical(v.pages.map((p) => p.blocks.map((b) => [b.is, b.word,
  "text" in b ? b.text : "", "lines" in b ? (b.lines ?? []).map((l) => [l.text, l.mark ?? ""]) : [], b.is === "compare" ? [b.his, b.there] : [], b.is === "meter" ? [b.n, b.of] : []])));
/** The command of the form of a report: a word of the LMS that is always the same. */
const FIXED = ["SetDailyReportData"];
const MAY_HIDE = [/^[0-9a-f]{64}$/, /^[0-9]{1,32}$/, /^(lms|own):[\w.-]+$/, /^[a-z]{1,2}-[\w.-]+$/, /^[^|\s]+(\|[^|\s]+)+$/];
/**
 * R49: whatever he approves changes what he sees, at both sizes; else he approves something that nobody showed him. Each value is changed
 * and the view drawn again; the recipient stands there by `toWhom`, as a block or as the title. `closed` says that a value can only be a fixed word, because its schema takes no other.
 */
export function unshown(j: Pick<JobKind, "view" | "unseen">, d: Draft<unknown>, closed: (content: unknown) => boolean): string[] {
  const wrong = new Set<string>(), hidden = new Set(j.unseen ?? []);
  for (const size of ["pc", "phone"] as const) {
    const see = (x: Draft<unknown>): string => { try { return inSight(j.view(x as Draft<never>, size)); } catch (e) { return `throws ${String(e)}`; } }, now = see(d), whom = toWhom(d.recipient), v = j.view(d as Draft<never>, size);
    if (v.title !== whom.word && !v.pages.some((p) => p.blocks.some((b) => canonical(b) === canonical(whom)))) wrong.add(`the recipient is not shown on ${size}`);
    for (const { at, value } of placesIn(d.content)) {
      const path = at.map((k) => (typeof k === "number" ? "*" : k)).join("."), all = others(value).map((x) => withOther(d, ["content", ...at], x));
      if (hidden.has(path)) {
        if (typeof value !== "string" || !(FIXED.includes(value) || MAY_HIDE.some((r) => r.test(value)) || all.every((x) => closed(x.content)))) wrong.add(`${path} may not be left out: it is no digest, number, key or fixed word`);
      } else if (all.some((x) => see(x) === now)) wrong.add(`${path || "content"} is not shown on ${size}`);
    }
  }
  return [...wrong];
}

/** `store` is the seeded store of the invented class; a job without an effect answers there. */
export async function conform(j: JobKind, store: MemoryStore): Promise<string[]> {
  const wrong: string[] = [];
  const known = (code: string, where: string): void => { if (!Object.hasOwn(WORDS, code)) wrong.push(`${where}: the table of words has no "${code}"`); };
  const left = new Set(j.unseen ?? []);
  for (const name of FIXTURE_NAMES) {
    const fx = j.fixtures[name], say = (s: string): void => { wrong.push(`${j.id} ${name}: ${s}`); };
    for (const [part, schema, value] of [["input", j.input, fx.input], ["facts", j.facts, fx.facts], ["edits", j.edits, fx.edits]] as const) if (!schema.safeParse(value).success) say(`${part} does not fit its schema`);

    const before = canonical(fx);
    const d = draftOf(j, fx.input, fx.facts, fx.edits);
    if (canonical(j.derive(fx.input, fx.facts, fx.edits)) !== canonical(d)) say("derive is not pure: two answers to one question");
    if (canonical(fx) !== before) say("derive changed what it was given");
    if (canonical(d.stops) !== canonical(fx.stops)) say(`stops ${d.stops.join(" ") || "nowhere"}`);
    for (const s of d.stops) known(s, `${j.id} ${name}`);

    for (const size of ["pc", "phone"] as const) {
      const v = viewSchema.safeParse(j.view(d, size));
      if (!v.success) { say(`view for ${size}: ${v.error.issues[0]?.message}`); continue; }
      known(v.data.title, `${j.id} ${size}`);
      for (const b of v.data.pages.flatMap((x) => x.blocks)) if (b.is !== "compare") known(b.word, `${j.id} ${size}`);
      if (v.data.pages.some((p) => p.blocks.length > BLOCKS_A_PAGE[size])) say(`a page for ${size} holds more than ${BLOCKS_A_PAGE[size]} blocks`);
      for (const p of v.data.presses) known(p.word, `${j.id} ${size}`);
      if ((j.effects.length > 0 || v.data.presses.length > 0) && (d.stops.length > 0 !== (v.data.presses[0]?.off !== undefined))) say(`the main button on ${size} does not follow the stops`);
    }

    const { sees, ...bare } = j.press(fx.input, d, fx.facts);
    const planned = { ...bare, base: "base" in bare ? baseDigest(d.base) : undefined, tap: `tap-try-${name}`, device: "pc", ...(bare.do === "approve_text" ? { decided: DECIDED } : {}) } as unknown as PlannedPress;
    const p = complete({ by: "teacher", min: 1, why: "", gives: { is: "kept" }, press: planned, sees }, (id) => (fx.ends === "question" ? "an older one" : store.get(id.slice(0, id.indexOf(":")), id.slice(id.indexOf(":") + 1))?.revision ?? ""));

    // The page gets the revisions of `sees` and of nothing else: an object it writes over and does not name there would always be a question.
    for (const id of writesOver(p, TEACHER)) if (!sees.includes(id) && store.get(id.slice(0, id.indexOf(":")), id.slice(id.indexOf(":") + 1))) say(`its press writes over ${id.slice(0, id.indexOf(":"))} and does not see it`);

    if (!fx.effect) {
      if (j.effects.length) say("name the effect it tries");
      const made = fromPress(p, { teacher: TEACHER, now: timeAt(1), find: (t, k) => store.get(t, k), ...NOTHING_READ, ask: (fn, args) => store.fn(fn, args), ruleOf: (k) => EFFECT_RULES[k as keyof typeof EFFECT_RULES], draft: () => drawn(j, fx.input, fx.facts, fx.edits) });
      if (!made.ok) { if (fx.ends !== "stopped" || made.code !== d.stops[0]) say(`press: ${made.code}`); continue; }
      const a = answerTo(p.tap, fx.ends === "not_kept" ? { ok: false, code: "store_busy" } : store.batch(made.batch, timeAt(1)), 1).is;
      if (a !== fx.ends) say(`the press ends ${a}, not ${fx.ends}`);
      continue;
    }

    const x = j.effects.find((e) => e.kind === fx.effect);
    if (!x) { say(`no effect ${fx.effect}`); continue; }
    if (x.rule !== EFFECT_RULES[x.kind]) say("its rule is not the one of effect/rules.ts");
    if (!("kind" in p) || p.kind !== x.kind) say("its press names another kind");
    const content = (x.content as { safeParse: (v: unknown) => { success: boolean; data?: unknown } }).safeParse(d.content);
    // A draft that is stopped may hold what the content forbids; the button is off.
    if (!content.success) { if (!d.stops.length) say("the content does not fit its schema"); }
    // What is stopped is not approved; the rest of it may not even be there.
    else for (const s of unshown(j, d, (c) => !(x.content as { safeParse: (v: unknown) => { success: boolean } }).safeParse(c).success)) say(s);
    for (const { at } of placesIn(d.content)) left.delete(at.map((k) => (typeof k === "number" ? "*" : k)).join("."));
    if (d.stops.length) {
      // The service refuses what the page shows as off, and nothing comes to the runner.
      const made = fromPress(p, { teacher: TEACHER, now: timeAt(1), find: (t, k) => store.get(t, k), ...NOTHING_READ, ask: (fn, args) => store.fn(fn, args), ruleOf: (k) => EFFECT_RULES[k as keyof typeof EFFECT_RULES], draft: () => drawn(j, fx.input, fx.facts, fx.edits) });
      if (made.ok) say("a press goes through although the button is off");
    }
    const dir = scratch("job"), world = { ...emptyWorld(), ...structuredClone(fx.world ?? {}) }, told: Told[] = [];
    // The fixtures name files by a digest of their own; here they get real ones, as `place` compares.
    const files = new Map<string, string>(), sent = structuredClone(d.content) as { files?: { name: string; sha256: string; pages: number }[]; file?: string; sha256?: string };
    if (sent.files) sent.files = sent.files.map((f) => { const made = inventedPdf(dir, f.name, f.pages); files.set(made.sha256, join(dir, f.name)); return made; });
    if (sent.file) { const made = inventedPdf(dir, sent.file, 4); files.set(made.sha256, join(dir, sent.file)); sent.sha256 = made.sha256; }
    const at = scratch("try");
    const e: Sending<never> = { subject: d.subject, thing: d.thing, day: d.day, recipient: d.recipient, content: sent as never, base: baseDigest(d.base), lms: (fx.input as { lms?: string }).lms ?? "", dir: at, plan: at, approve: "", settings: SETTINGS, graded: () => true };
    const tools = fakeTools(world, name, told, files);
    await carryOut(x, e, tools);
    const end = ENDS[told.at(-1)!.name];
    if (end !== fx.ends) say(`the effect ends ${end} (${JSON.stringify(told.at(-1))}), not ${fx.ends}`);
    const count = world.done.length;
    if (count !== (name === "ok" || name === "unverified" ? 1 : 0)) say(`it happened ${count} times`);
    if (told.filter((t) => t.name === "begin").length > 1) say("begun twice");
    const begun = told.find((t) => t.name === "begin"), done = told.at(-1)!;
    if (begun && begun.base !== e.base) say("the plan stands on another row than the draft");
    if (done.name === "confirm" && !traceFits(x.kind, done.trace)) say("its trace does not fit");
    if (end === "uncertain") {
      await lookAgain(x, { ...e, dir: scratch("look"), approve: begun?.approve ?? "" }, tools, { last: true, sinceCallMs: Infinity, neverBegan: false });
      // It did happen, so a look may find it or say that it cannot tell; "not there" would lead to a second one.
      if (!["confirm", "cannot_tell"].includes(told.at(-1)!.name)) say(`after it happened, the look says ${told.at(-1)!.name}`);
      if (world.done.length !== 1) say("the look did something");
    }
  }
  for (const path of left) wrong.push(`${j.id}: \`unseen\` names ${path}, and no fixture has it`);
  return wrong;
}
