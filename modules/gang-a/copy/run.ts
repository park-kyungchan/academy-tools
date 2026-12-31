#!/usr/bin/env bun
/**
 * The copy of the real records into a store of version 7, from COPIES of the live files only, and the way back.
 *
 *   bun copy/run.ts make    --from=<dir> --days=<dir> --out=<dir> [--as-of=<day>] [--pupils=<file>] [--provenance=<key> --commit=<40 hex>] [--postgres=<socket dir>]
 *   bun copy/run.ts questions --from=<dir> --days=<dir> --out=<dir> [--pupils=<file>] [--answers=<file>]
 *   bun copy/run.ts compare --from=<dir> --days=<dir> --out=<dir> [--pupils=<file>] [--postgres=…]
 *   bun copy/run.ts back    --out=<dir> [--store=<dir>] [--from=<dir>] [--pupils=<file>] [--since=<UTC>] [--version-6] [--postgres=…]
 *   bun copy/run.ts boards  --from=<dir> --days=<dir> --out=<dir> --on=<day>[,<day>…] [--pupils=<file>]
 *   bun copy/run.ts time    --out=<dir> [--postgres=…]
 *
 * `--from` holds academy_memory.sqlite, edu-ops-cache.sqlite and, if there is one, readings.json. All output is
 * real data: it goes to `--out` (0700) and never into the repository. The terminal shows counts and no names. `questions` writes
 * questions.json, the old sentences and silent books that only he can say the meaning of, and takes his answers into readings.json, both in
 * `--out`. Beside the list of pupils lie corrected.json, which `back` writes, and taken.json, which `questions` writes; every later copy needs both.
 */
import { randomBytes } from "node:crypto";
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { canonical } from "../contract/canonical.ts";
import { storeRef as ref } from "../contract/keys.ts";
import { V6_PATH, V7_PATH } from "../contract/schema/build.ts";
import type { BoardRow } from "../contract/schema/functions.ts";
import type { Books } from "../contract/store/books.ts";
import { answersIn, entryId, growTaken, markPending, newTo, noneNewer, noneReplaced, readingsAt, replacedBy } from "./answers.ts";
import { asSix, leftOver, wordsBack, writeFiles, writeOld } from "./back.ts";
import { compareNew, compareOld, type Compared, type Difference } from "./compare.ts";
import { correctedCopies, correctedFor, correctedWith, growCorrected, type Corrections } from "./corrected.ts";
import { addDays, asOf, CLOCKED, derive, V7_ONLY, type Derived, type Sources } from "./derive.ts";
import { RULES, ruleOf } from "./left.ts";
import { below, CopyRefusal, notLive, notMoved, outside, writeWhole } from "./places.ts";
import { grow, listAt, pupilKeys, pupilsKnown, readList, type Pupils } from "./pupils.ts";
import { answersFile, digest, HIS, WITHDRAWN, type Refused } from "./questions.ts";
import { againstFirst, keysOfWords, since, together, type Since } from "./since.ts";
import { readCache, readDays, readMemory, type Memory } from "./sources.ts";
import { cleanNew, DOMAIN, Engine, InMemory, settle, StoreFile, throwAway, write, type Provenance, type Reader } from "./store.ts";
import { tally, uneven, type Tally } from "./tally.ts";

export const today = (): string => new Date(Date.now() + 9 * 3_600_000).toISOString().slice(0, 10);
const clock = (): string => `${new Date().toISOString().slice(0, 19)}Z`;
const typesOf = (schema: string): string[] => Object.keys((JSON.parse(readFileSync(schema, "utf8")) as { object_types: object }).object_types).sort();

/** `list`: the list of pupils, beside which his corrections lie. */
/** `moved`: how the caller sees a store that already is of version 7, as version 6 had it (`from-record`). */
export function sources(from: string, days: string, list: string, books?: Books, moved?: (seven: Memory) => { memory: Memory; corrected: Corrections }): Sources {
  const read = readMemory(join(notMoved(from), "academy_memory.sqlite")), file = join(from, "readings.json");
  // A new store made from one that has moved would lose what he pressed since: whoever only reads says so with `moved`.
  if (read.version >= 7 && !moved) throw new CopyRefusal("store_already_moved", `${from} holds a store of version ${read.version}`);
  const { memory, corrected } = moved && read.version >= 7 ? moved(read) : { memory: read, corrected: correctedFor(read, list) };
  const lms = memory.objects.filter((o) => o.type === "student").map((o) => String(o.props["student_id"] ?? "")).filter(Boolean);
  return { memory, cache: readCache(join(from, "edu-ops-cache.sqlite"), lms), days: readDays(days), corrected, ...(books ? { books } : {}), ...(existsSync(file) ? { readings: readingsAt(file) } : {}) };
}

const refusedText = (all: readonly Refused[]): string => all.map((x) => `- ${x.place}: ${x.why}`).join("\n") || "- none";
/** Without a place: the terminal names no pupil. */
const readingsLine = (d: Derived): string => `readings.json: ${d.readings} entries count, ${d.refused.length} are refused and close nothing`;

export function reportOf(d: Derived, old: Compared, made: Compared, counted: readonly Tally[], misplaced: readonly Difference[] = []): string {
  const table = (c: Compared): string => ["| Type | Expected | In the store |", "| --- | ---: | ---: |", ...Object.entries(c.counts).map(([t, n]) => `| ${t} | ${n.old} | ${n.now} |`)].join("\n");
  const list = (m: Map<string, number>): string => [...m].sort((a, b) => b[1] - a[1]).map(([k, n]) => `- ${n}: ${k}`).join("\n") || "- none";
  const why = [...d.left].sort((a, b) => b[1] - a[1]).map(([k, n]) => `- ${n}: ${k} [${ruleOf(k)}]`).join("\n") || "- none", rules = Object.entries(RULES).map(([k, x]) => `- ${k}: ${x}`).join("\n");
  const never = d.never.map((x) => `- ${x.place}: ${x.day || "day not known"}, ${x.title}, ${x.wrong ?? "nobody knows how many"} wrong`).join("\n") || "- none";
  const nameless = d.nameless.map((x) => `- ${x.place.startsWith("|") ? `nobody${x.place}` : x.place}: ${x.answers} answers, ${x.wrong} wrong${x.listed.length ? `; a test with this number is on the list of ${x.listed.join(", ")}` : ""}`).join("\n") || "- none";
  const unsaid = [...d.unsaid.map((x) => `- ${x.file}: ${x.pupil}, ${x.day}, "${x.title}", ${x.items} items${x.lms_paper_no ? `, number ${x.lms_paper_no}` : ""}${x.rows?.length ? `, rows ${x.rows.join(", ")}` : ""}`), ...d.sheetRows.map((x) => `- ${x.file}: ${x.day}, row ${x.row}, "${x.note}"`), ...[...Map.groupBy(d.rowsUnsaid, (x) => x.split("/")[0]!)].map(([day, xs]) => `- ${day}, rows without a file: ${xs.map((x) => x.replace(/^.*row /, "")).join(", ")}`)].join("\n") || "- none";
  const papersOut = d.papersOut.map((x) => `- ${x.file}: ${x.pupil}, ${x.day}, "${x.title}", ${x.why}${x.rows.length ? `, rows ${x.rows.join(", ")}` : ""}`).join("\n") || "- none";
  const undated = d.undatedBooks.map((x) => `- ${x.pupil}|${x.code}: ${x.label}`).join("\n") || "- none";
  const all = [...old.differences, ...made.differences, ...misplaced];
  const lost = uneven(counted), sum = ["| Source, counted a second time | Rows | In the store | Left out | |", "| --- | ---: | ---: | ---: | --- |", ...counted.map((x) => `| ${x.source} | ${x.rows} | ${x.entered} | ${x.left} | ${lost.includes(x) ? "DIFFERS" : ""} |`), `| rows with another pupil or nobody | ${misplaced.length} | 0 | 0 | ${misplaced.length ? "DIFFERS" : ""} |`].join("\n");
  return [`# The copy, ${clock()}`, `Differences: ${all.length + lost.length}`, [...all.map((x) => `- ${x.what} ${x.type} ${x.key} ${x.fields.join(", ")}`), ...lost.map((x) => `- rows ${x.source}: ${x.rows} are not ${x.entered} + ${x.left}`)].join("\n") || "- none",
    "## Every row of the sources", sum,
    "## Objects of version 6", table(old), "## Made from the cache and the day files", table(made), "## Not entered, by kind and rule", why, rules, "## Books in use without a registered day", undated, "## Tests that lack answers and that no later reading completes", never, "## Answers without the name of their test or without a pupil", nameless, "## Papers of which the ledger does not say whether they were printed", unsaid, "## Papers left out because replaced or not printed", papersOut, `## Entries of readings.json: ${d.readings} count, ${d.refused.length} are refused`, refusedText(d.refused), "## Entered with a remark", list(d.notes), ""].join("\n\n");
}

const countOf = (r: BoardRow): string => (r.part === "homework" ? (r.n < 0 ? "unknown" : String(r.n)) : String(r.n || ""));
const rowLine = (r: BoardRow, name: (k: string) => string): string => `  ${r.part}: ${[r.label.replace(/\n/g, " / "), r.state, r.kind, r.day, countOf(r), name(r.about), name(r.text)].filter(Boolean).join(" | ")}`;
/** The board of each lesson part of a day as it stood that morning, in words. */
export function boardsOn(s: Sources, pupils: Record<string, string>, day: string, schema: unknown, memory?: Memory): string {
  const d = derive(asOf(s, day, memory), pupils, day), t = new InMemory(schema);
  write(t, d.steps, CLOCKED, clock());
  const units = new Map([...d.editions.values()].flatMap((e) => e.units.map((u) => [u.key, `${e.name} ${u.code} ${u.section ?? u.title}`])));
  const name = (k: string): string => units.get(k) ?? d.editions.get(k)?.name ?? (/^(d-|\d+$)/.test(k) ? "" : k);
  const weekday = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"][new Date(day).getUTCDay()]!;
  const seats = t.fn("sql_lesson_part", { today: day, weekday }) as { student: string; name: string; part: number }[];
  const out = [`# Boards of ${day} (${weekday}), from what was known before that day`];
  for (const part of [1, 2]) {
    const here = seats.filter((x) => x.part === part);
    if (!here.length) continue;
    const rows = t.fn("sql_board", { students: here.map((x) => x.student), today: day, recent: addDays(day, -14) }) as BoardRow[];
    out.push(`## Part ${part}`);
    for (const p of here) {
      const mine = rows.filter((r) => r.student === p.student), items = Map.groupBy(mine.filter((r) => r.part === "item"), (r) => `${name(r.about) || "no place"} | ${r.kind} ${r.day}`);
      out.push(`### ${p.name}`, ...mine.filter((r) => !["item", "section", "pupil"].includes(r.part)).map((r) => rowLine(r, name)),
        `  open: ${mine.filter((r) => r.part === "item").length} answers in ${items.size} tests, ${mine.filter((r) => r.part === "section").length} sections`, ...[...items].sort().map(([k, v]) => `    ${k}: ${v.sort((a, b) => a.n - b.n).map((r) => r.label + (r.state === "ungraded" ? " (to mark)" : "")).join(", ")}`));
    }
  }
  return out.join("\n");
}

const spread = (ms: number[]): string => { const s = ms.sort((a, b) => a - b), at = (q: number): string => s[Math.min(s.length - 1, Math.floor(q * s.length))]!.toFixed(0); return `median ${at(0.5)} ms, 9 of 10 within ${at(0.9)} ms, n ${s.length}`; };
/** The board of each lesson part and one press, as a service calls them: one process of the engine for each. */
export function measure(t: Engine, rounds = 15): string[] {
  const seats = t.all("enrollment").map((o) => ({ student: (o.props["student"] as { native_key: string }).native_key, part: Number(o.props["part"]) })), day = today(), out: string[] = [];
  const timed = (f: () => unknown): number => { const a = performance.now(); f(); return performance.now() - a; };
  out.push(`engine alone: ${spread(Array.from({ length: rounds }, () => timed(() => Bun.spawnSync(["ont", "--version"]))))}`);
  for (const group of [seats.filter((s) => s.part === 1), seats.filter((s) => s.part === 2), seats]) {
    const args = { students: group.map((s) => s.student), today: day, recent: addDays(day, -14) }, rows = (t.fn("sql_board", args) as unknown[]).length;
    out.push(`board of ${group.length} pupils, ${rows} rows: ${spread(Array.from({ length: rounds }, () => timed(() => t.fn("sql_board", args))))}`);
  }
  const sections = t.all("section_state").filter((o) => o.props["state"] === "open" && !o.props["decision"]).slice(0, rounds);
  const presses = sections.map((o, i) => timed(() => {
    const r = t.batch({ request_id: `time-${Date.now()}-${i}`, actions: [{ request_id: "1", action_type: "judge_section", expected: [{ id: ref("section_state", o.key), revision: o.revision }], parameters: { this: ref("lesson_decision", `d-time-${Date.now()}-${i}`), teacher: ref("teacher", "t-1"), proposal_by: "nobody", seen: [], options: ["done", "open"], choice: "open", expected: "a measurement", check_on: day, blind: false, on_paper_first: false, device: "terminal", tapped_at: clock(), section_state: ref("section_state", o.key), verdict: "open", since_on: day } }] });
    if (!r.ok) throw new CopyRefusal("press_refused", `${r.code} ${r.failed.join(",")}`);
  }));
  out.push(`one press (judge_section with its revision): ${spread(presses)}`);
  return out;
}

const UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;
/** Nobody can say later under which word a store below `/var/lib` was made, so it names it from the start. */
function provenance(key: string | undefined, commit: string | undefined, out: string): Provenance | undefined {
  if (key === undefined && commit === undefined && !below(out, "/var/lib")) return undefined;
  if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(key ?? "") || !/^[0-9a-f]{40}$/.test(commit ?? "")) throw new CopyRefusal("provenance_missing", "--provenance=<key of the decision> --commit=<40 hex>");
  return { key: key!, commit: commit! };
}
const total = (counts: Record<string, number>): number => Object.values(counts).reduce((n, x) => n + x, 0);

/**
 * The way back. All of it is made beside `back/` and takes its name at the end, so what stands there is always whole. It is written also
 * when a row is missing: then he needs it most.
 */
function back(o: { store: string | undefined; kind: string; from: string | undefined; out: string; list: string; since: string; six: boolean; say: (s: string) => void }): number {
  const dir = join(o.out, "back"), old = join(o.out, "back.old");
  const wholeNew = (): string[] => readdirSync(o.out).filter((x) => x === "back.new" || /^back\.new-\d+-[0-9a-f]{8}$/.test(x)).map((x) => join(o.out, x));
  // Killed between the two renames at the end: `back.new` or `back.new-<pid>-<hex>` is whole then, and it gets its name before anything else is tried.
  if (!existsSync(dir) && existsSync(join(old, "open-work.json"))) renameSync(wholeNew().find((d) => existsSync(join(d, "open-work.json"))) ?? old, dir);
  // Only what an earlier run of this command made is taken away, and only while `back/` stands or there never was one.
  if (existsSync(dir) && !existsSync(join(dir, "open-work.json"))) throw new CopyRefusal("not_mine_to_replace", dir);
  cleanNew(dir);
  try { rmSync(old, { recursive: true, force: true }); } catch { /* a killed run's engine may still be exiting */ }
  const next = join(o.out, `back.new-${process.pid}-${randomBytes(4).toString("hex")}`), scratch = join(next, "read");
  let file: StoreFile | null = null, told: Since | null = null, said: Record<string, number> = {}, differences: Difference[] = [];
  try {
    mkdirSync(scratch, { recursive: true, mode: 0o700 });
    file = o.kind === "sqlite" ? new StoreFile(o.store ?? join(o.out, "sqlite"), scratch) : null;
    const t: Reader = file ?? new Engine(join(o.out, o.kind));
    told = file ? since(file.ledger()) : null;
    const words = wordsBack(t), keys = keysOfWords(words);
    const pupils: Pupils = grow(o.list, keys), lists: Difference[][] = [told?.unexplained ?? []];
    if (o.from) lists.push(againstFirst(readMemory(join(notMoved(o.from), `${DOMAIN}.sqlite`)), t, { ...pupils, ...keys }, told));
    growCorrected(o.list, correctedCopies(t));
    said = { ...writeFiles(t, next, o.since) };
    const put = (name: string, v: unknown): void => writeFileSync(join(next, name), JSON.stringify(v, null, 1), { mode: 0o600 });
    // What version 6 has no place for is written down whichever way he goes back: no other file here holds his checks, marks and notes.
    const left = leftOver(t, typesOf(V7_PATH), words, told ? (x) => told!.isNew(x) || told!.touched(x) : null);
    put("left.json", left);
    said["left"] = left.rows.length;
    if (told) said["left_since"] = left.rows.filter((r) => r.since).length;
    if (o.six) {
      const academy = Engine.open(join(next, "academy"), V6_PATH);
      writeOld(t, academy, clock());
      settle(academy.dir);
      // Read again from the file itself, by way of a copy, for a reader leaves side files beside what it reads: every old row that stands
      // here is there under its old word, and nothing else.
      const again = join(scratch, "six.sqlite");
      copyFileSync(join(academy.dir, `${DOMAIN}.sqlite`), again);
      lists.push(compareOld(readMemory(again), t, keys).differences.filter((d) => d.what !== "changed" || d.fields.some((f) => !(Object.hasOwn(V7_ONLY, d.type) && V7_ONLY[d.type as keyof typeof V7_ONLY]?.includes(f)))).map((d) => ({ ...d, what: d.what === "extra" ? "missing" : d.what === "missing" ? "extra" : d.what })));
    }
    differences = together(...lists);
    put("differences.json", { differences, added: told?.added ?? null, changed: told?.changed ?? null });
    file?.close(); file = null;
    rmSync(scratch, { recursive: true, force: true });
    if (existsSync(dir)) renameSync(dir, old);
    renameSync(next, dir); rmSync(old, { recursive: true, force: true });
  } catch (e) {
    file?.close();
    rmSync(next, { recursive: true, force: true });
    throw e;
  }
  cleanNew(dir);
  if (told) o.say(`since the copy: ${total(told.added)} new rows (${Object.entries(told.added).map(([k, n]) => `${k} ${n}`).join(", ") || "none"}), ${total(told.changed)} changed by an action`);
  o.say(`${differences.length} rows missing, or changed without an action${differences.length ? `, named in ${join(dir, "differences.json")}` : ""}; ${dir}`);
  o.say(JSON.stringify({ ...said, differences: differences.length }));
  return differences.length ? 1 : 0;
}

/**
 * What only he can say, as one file for a page; and his answers back into `readings.json`. That one is written in `--out`, from the one of
 * `--from` at first, and has to be laid beside the sources for the next `make`. An answer to something that has changed is not taken, and
 * neither does his older answer to that sentence stand: it is asked again. What was taken is told to every other output (`answers.ts`).
 */
function questions(o: { from: string; days: string; out: string; list: string; answers: string | undefined; books: Books | undefined; on: string; say: (s: string) => void; rename?: ((from: string, to: string) => void) | undefined }): number {
  // After the move `--from` holds version 7: it is read as version 6 had it, and its pupils have their keys already.
  let known: Record<string, string> | null = null;
  const s = sources(o.from, o.days, o.list, o.books, (seven) => {
    const scratch = mkdtempSync(join(tmpdir(), "gang-a-seven-"));
    try {
      const t = new StoreFile(o.from, scratch);
      known = { ...Object.fromEntries(Object.entries(wordsBack(t)).map(([key, word]) => [word, key])), ...readList(o.list) };
      return { memory: asSix(t, seven.first), corrected: correctedWith(o.list, correctedCopies(t)) };
    } finally { rmSync(scratch, { recursive: true, force: true }); }
  }), mine = answersIn(o.out), kept = existsSync(mine) ? readingsAt(mine) : s.readings ?? [];
  // His answers may have been taken through another output since: here they would be lost without a word.
  const strange = newTo(kept, s.readings ?? []);
  if (strange) throw new CopyRefusal("answers_elsewhere", `${strange} entries of readings.json in --from were never in ${mine}; name a new --out, which begins with them`);
  const sourceName = existsSync(mine) ? mine : "readings.json in --from";
  const pupils = known ?? pupilKeys(s.memory, o.list);
  let readings = kept, turned: Refused[] = [];
  if (o.answers !== undefined) {
    const got = answersFile.safeParse(JSON.parse(readFileSync(notLive(o.answers), "utf8")));
    if (!got.success) throw new CopyRefusal("answers_unreadable", '{"provenance", "answers": [{"place", "text", "means", "shown"?}]}');
    if (got.data.provenance !== HIS) throw new CopyRefusal("answers_not_confirmed", `only his own answers, "provenance": "${HIS}"`);
    const places = new Set(got.data.answers.map((x) => x.place)), others = kept.filter((x) => !places.has(String((x as { place?: unknown } | null)?.place))), said = got.data.answers.map((x) => ({ ...x, provenance: HIS }));
    turned = derive({ ...s, readings: [...others, ...said] }, pupils, o.on).refused.filter((x) => places.has(x.place));
    // What stood there before is named in the new entry, so that a file which still holds it is known for the older one.
    const older = Map.groupBy(kept, (x) => (x as { place?: unknown } | null)?.place), chain = (place: string): string[] => [...new Set((older.get(place) ?? []).flatMap((x) => [entryId(x), ...replacedBy(x)]))];
    readings = [...others, ...said.flatMap((x): unknown[] => {
      const was = older.get(x.place) ?? [], instead = chain(x.place);
      if (turned.some((y) => y.place === x.place)) return was.length ? [{ ...x, provenance: WITHDRAWN, instead }] : [];
      return was.length === 1 && canonical({ ...(was[0] as object), instead: null }) === canonical({ ...x, instead: null }) ? was : [was.length ? { ...x, instead } : x];
    })];
    const answered = new Set([...places].map(digest));
    noneReplaced(o.list, kept, sourceName, readings, answered);
    // Record pending entries in taken.json before writing readings.json, then commit them to stand afterwards:
    // a kill between the two still blocks `make`, yet lets him answer that place anew with a different answer.
    markPending(o.list, readings, answered, o.rename);
    writeWhole(mine, JSON.stringify(readings, null, 1), o.rename);
    growTaken(o.list, readings, o.rename, answered);
    o.say(`${places.size - new Set(turned.map((x) => x.place)).size} answers taken into ${mine}, ${new Set(turned.map((x) => x.place)).size} not taken: what they speak of has changed`);
  } else {
    noneReplaced(o.list, kept, sourceName);
    if (existsSync(mine)) growTaken(o.list, readings, o.rename);
  }
  const d = derive({ ...s, readings }, pupils, o.on), file = join(o.out, "questions.json");
  writeWhole(file, JSON.stringify({ made_at: clock(), questions: d.questions, books: d.books, papers: [...d.unsaid.filter((p) => p.here).map(({ here: _, ...p }) => p), ...d.sheetRows], homework: d.homework, refused: [...turned, ...d.refused] }, null, 1));
  o.say(`${d.questions.length} old sentences and ${d.books.length} books wait for his answer, ${d.homework.length} homeworks for his hand on the screen; ${file}`);
  o.say(readingsLine(d));
  return turned.length ? 1 : 0;
}

const TEXTS = ["from", "days", "out", "postgres", "on", "pupils", "provenance", "commit", "store", "since", "answers", "as-of"] as const;
/** `given`: books and day of an invented class; else the public structure files and today. */
export function main(argv: string[], given: { books?: Books; today?: string; rename?: (from: string, to: string) => void } = {}): number {
  const { values, positionals } = parseArgs({ args: argv, allowPositionals: true, options: { ...Object.fromEntries(TEXTS.map((n) => [n, { type: "string" as const }])), "version-6": { type: "boolean" } } });
  const v = values as Partial<Record<(typeof TEXTS)[number], string>> & { "version-6"?: boolean };
  const need = (n: (typeof TEXTS)[number]): string => { const x = v[n]; if (!x) throw new CopyRefusal("option_missing", `--${n}`); return x; };
  const command = positionals[0] ?? "", on = given.today ?? today(), say = (s: string): void => { process.stdout.write(`${s}\n`); };
  if (!["make", "compare", "questions", "back", "boards", "time"].includes(command)) throw new CopyRefusal("command_unknown", "make, compare, questions, back, boards or time");
  // Every place is looked at before anything is made.
  for (const n of ["from", "days", "store", "answers"] as const) if (v[n]) notLive(v[n]);
  const asOfDay = v["as-of"];
  if (asOfDay !== undefined) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(asOfDay)) throw new CopyRefusal("option_wrong", "--as-of=<YYYY-MM-DD>");
    if (below(need("out"), "/var/lib")) throw new CopyRefusal("live_store_refused", "--as-of is refused below /var/lib");
  }
  const pg = v.postgres ? throwAway(v.postgres) : undefined, kind = pg ? "postgres" : "sqlite", accepted = command === "make" ? provenance(v.provenance, v.commit, need("out")) : undefined;
  const out = outside(need("out")), list = listAt(v.pupils ?? join(out, "pupils.json"));
  if (command === "make" || command === "compare") {
    const from = need("from"), days = need("days"), memory = join(from, `${DOMAIN}.sqlite`), s = sources(from, days, list, given.books), cutMemory = asOfDay ? readMemory(memory, new Date(`${asOfDay}T00:00:00+09:00`)) : undefined, src = asOfDay ? asOf(s, asOfDay, cutMemory) : s, at = join(out, kind), store = (): Engine => Engine.open(at, V7_PATH, { postgres: pg, provenance: accepted });
    if (command === "make") noneNewer(out, list, s.readings ?? []);
    // The keys that a store has are asked for before a new one is made or a row is written.
    const pupils = command === "make" ? pupilKeys(s.memory, list, existsSync(join(at, "roles.json")) ? keysOfWords(wordsBack(store())) : {}) : pupilsKnown(s.memory, list), d = derive(src, pupils, asOfDay ?? on);
    const t = command === "make" ? store() : new Engine(at);
    if (command === "make") {
      const a = performance.now(), w = write(t, d.steps, CLOCKED, clock());
      say(`${kind}: ${w.steps} steps written in ${w.batches} batches (${w.actions} actions), ${w.there} were there, ${w.drift.length} differ and were left, ${((performance.now() - a) / 1000).toFixed(1)} s`);
    }
    const old = compareOld(cutMemory ?? readMemory(memory), t, pupils), made = compareNew(d.steps, t, typesOf(V7_PATH));
    // Of a day that is cut out there is nothing to count against: the sources hold all days.
    const { counts: counted, whose } = asOfDay ? { counts: [], whose: [] } : tally({ memory, cache: join(from, "edu-ops-cache.sqlite"), days }, t, d);
    const file = join(out, `report-${kind}.md`), wrong = old.differences.length + made.differences.length + uneven(counted).length + whose.length;
    if (!pg) settle(t.dir);
    writeWhole(file, reportOf(d, old, made, counted, whose));
    const sum = (c: Compared): number => Object.values(c.counts).reduce((n, x) => n + x.now, 0);
    say(`${d.questions.length} old sentences and ${d.books.length} books wait for his answer (\`questions\`); ${readingsLine(d)}`);
    say(`compared: ${sum(old)} objects of version 6, ${sum(made)} from the cache and the day files, ${wrong} differences; ${file}`);
    return wrong ? 1 : 0;
  }
  if (command === "back") {
    if (v.since !== undefined && !UTC.test(v.since)) throw new CopyRefusal("option_wrong", "--since=<YYYY-MM-DDThh:mm:ssZ>");
    if (v.store && pg) throw new CopyRefusal("option_wrong", "--store is a SQLite copy; it goes without --postgres");
    return back({ store: v.store, kind, from: v.from, out, list, since: v.since ?? "", six: v["version-6"] === true, say });
  }
  if (command === "questions") return questions({ from: need("from"), days: need("days"), out, list, answers: v.answers, books: given.books, on, say, rename: given.rename });
  if (command === "boards") {
    const from = need("from"), s = sources(from, need("days"), list, given.books), pupils = pupilKeys(s.memory, list), schema = JSON.parse(readFileSync(V7_PATH, "utf8")) as unknown;
    mkdirSync(join(out, "boards"), { recursive: true, mode: 0o700 });
    for (const day of need("on").split(",")) { const file = join(out, "boards", `${day}.md`); writeFileSync(file, `${boardsOn(s, pupils, day, schema, readMemory(join(from, `${DOMAIN}.sqlite`), new Date(`${day}T00:00:00+09:00`)))}\n`, { mode: 0o600 }); say(file); }
    return 0;
  }
  // A press changes a store, so the file is copied first; on PostgreSQL the server itself is a throw-away.
  if (pg) { measure(new Engine(join(out, kind))).forEach(say); return 0; }
  const dir = mkdtempSync(join(tmpdir(), "gang-a-time-"));
  try { cpSync(join(out, kind), dir, { recursive: true }); measure(new Engine(dir)).forEach(say); } finally { rmSync(dir, { recursive: true, force: true }); }
  return 0;
}
/**
 * What went wrong, in one line without a word of the data: a refusal by its code, and anything else by its kind and place, for its own text
 * can quote a file or name a pupil.
 */
export function faultOf(e: unknown): string {
  if (e instanceof CopyRefusal) return e.message;
  const { name, code, stack } = (e instanceof Error ? e : {}) as { name?: string; code?: unknown; stack?: string };
  const at = /\/(copy|contract|from-record)\/((?:[\w-]+\/)*[\w-]+\.ts:\d+)/.exec((stack ?? "").split("\n").filter((l) => /^\s*at /.test(l)).join("\n"));
  return `copy_broken: ${[name, typeof code === "string" && /^[A-Z_]+$/.test(code) ? code : ""].filter((x) => x && /^\w+$/.test(x)).join(" ") || "unknown"} at ${at ? `${at[1]}/${at[2]}` : "a place not known"}`;
}
/** The command as a process: 0 all is equal, 1 a difference, 2 a refusal or a fault. */
export function asProcess(argv: string[], given: Parameters<typeof main>[1] = {}): never {
  try { process.exit(main(argv, given)); } catch (e) { process.stderr.write(`${faultOf(e)}\n`); process.exit(2); }
}
if (import.meta.main) asProcess(process.argv.slice(2));
