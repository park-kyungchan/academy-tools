/**
 * What the print tool knows and what its presses do (R38 to R44, R90, R92 of jobs.md). Pure: it holds every state, line, key, reason and
 * word; `screen/jobs/print.ts` only draws it. What has come out of the printer already is said here once: `printed`.
 */
import { restOf, type Beside } from "../../../contract/job/kinds/print.ts";
import type { EffectLine } from "../../../contract/messages/api.ts";
import { effectKey } from "../../../contract/keys.ts";
import type { OpenJob } from "../../job.ts";
import { knows } from "../../words.ts";

export type Sides = "one-sided" | "two-sided-long-edge" | "two-sided-short-edge";
export type Color = "color" | "monochrome";
interface Content { files?: { name: string; sha256: string; pages: number; role?: "answer" }[]; sheets?: number; sides?: Sides; color?: Color; copies?: number; printer?: string; came_out?: { print: string; sheets: number }[] }

export interface KeyModel { id: string; text: string; selected?: boolean; /** Why it is off, as a code. */ off?: string; go: () => void }
export interface FileModel { index: number; title: string; pages: number; pagesText: string; sheets: number; /** Its first page, as it will come out. */ previewUrl: string; isAnswer: boolean }
export interface PrinterModel {
  id: string; name: string; state: "ready" | "busy" | "away"; twoSided: boolean | null; color: boolean | null;
  ink: { name: string; percent: number | null; text: string }[];
  /** What he must know before he sends a paper there: what it cannot do, or why it does not answer. */
  lacks: string[];
}
/** Where the sheets are. `set`: still before the machine; `in`: it prints; `unsure`: nobody knows how many; `out`: all are there; `short`: some are. */
export type Stage = "set" | "in" | "unsure" | "out" | "short";
export interface PrintModel {
  loaded: boolean; stage: Stage;
  /** Its settings may be changed here and now. */
  open: boolean;
  files: FileModel[]; top: number;
  totalPages: number | null; totalSheets: number | null; sides: Sides; color: Color; copies: number;
  /** The settings in one line, as they are approved. */
  way: string;
  answerOnly: boolean; answerInside: boolean;
  printerId: string; printerName: string; printerCard: PrinterModel | null; others: { printer: PrinterModel; key: KeyModel }[];
  colorKeys: KeyModel[]; sidesKeys: KeyModel[]; copyKeys: { less: KeyModel; more: KeyModel };
  /** Whole sets, one after the other (R100): only where there are several papers and several copies. */
  setsKey: KeyModel | null;
  /** Each set as it comes out, by the letters of its papers; empty when it is not printed in sets. */
  order: string[][];
  /** What the chosen printer cannot do of what is asked: it stops the print until he presses the change. */
  crossed: { what: "color" | "sides"; text: string; /** None for the rest of a short print: it is like the first sheets, or it is not printed there. */ key: KeyModel | null }[];
  /** The rest of a short print has the settings of the first; there is nothing to choose but the printer. */
  bound: boolean;
  /** A print that still waits for its turn and is another one than what stands here now. */
  waits: string;
  /** What is not as usual, each in a few words, and the one press back to the usual. */
  unusual: string[]; asUsual: KeyModel | null;
  unusedPrinter: boolean; oneCopy: KeyModel | null;
  /** Why it cannot be printed so, and the way out. */
  stop: { text: string; key?: KeyModel } | null;
  /** A short print: what came, by his count, and what is missing; null where nobody has said how many. */
  short: { sheetsOut: number | null; sheetsTotal: number; left: number | null; previewUrl: string; /** Of each paper, how many sheets are there and how many are missing. */ papers: { index: number; title: string; out: number; left: number }[] } | null;
  out: { sheets: number | null; text: string } | null;
  again: KeyModel | null; never: KeyModel | null;
  /** Only where the foot does not offer it any more, because he has closed its line. */
  rest: KeyModel | null;
  /** Another place where the paper can go: the folder of the pupil on Drive (R44). */
  drive: KeyModel | null;
  /** It goes to Drive now, and to no printer: under which name, how that stands, and the way back. */
  upload: { pupil: string; title: string; version: string; text: string; back: KeyModel | null } | null;
  counted: string[];
}

const SIDES_WORD: Readonly<Record<Sides, string>> = { "one-sided": "print.one_sided", "two-sided-long-edge": "print.two_sided_long", "two-sided-short-edge": "print.two_sided_short" };
const USUAL: { sides: Sides; color: Color; copies: number } = { sides: "two-sided-long-edge", color: "color", copies: 1 };
/** At this much ink the print may come out pale. */
const LOW = 10;
const sheetsOf = (pages: number, sides: Sides): number => (sides === "one-sided" ? pages : Math.ceil(pages / 2));
/** The day on his clock. */
const dayOf = (at: string): string => new Date(at).toLocaleDateString("sv-SE");
const bare = (recipient: string): string => recipient.replace(/^printer:/, "");
const contentOf = (text: string | undefined): Content | null => { try { return text ? (JSON.parse(text) as Content) : null; } catch { return null; } };
/** One set of a print that names its files again for each set (R100), and how many sets there are. Files that do not repeat are one set. */
function oneSet<T extends { name: string; sha256: string }>(files: readonly T[], of: number): { files: readonly T[]; sets: number } {
  const again = of > 0 && files.length > of && files.length % of === 0 && files.every((f, i) => f.sha256 === files[i % of]!.sha256 && f.name === files[i % of]!.name);
  return again ? { files: files.slice(0, of), sets: files.length / of } : { files, sets: 1 };
}
/** The sheets of each file that are among the first `out` of a print, one copy after the other. */
function shares(files: readonly { pages: number }[], sides: Sides, copies: number, out: number): { out: number; of: number }[] {
  const all = files.map(() => ({ out: 0, of: 0 }));
  let left = out;
  for (let copy = 0; copy < copies; copy++) files.forEach((f, i) => { const n = sheetsOf(f.pages, sides), gone = Math.min(left, n); left -= gone; all[i]!.out += gone; all[i]!.of += n; });
  return all;
}
const isOpen = (l: EffectLine | undefined): boolean => l !== undefined && ["queued", "waiting", "sending", "uncertain"].includes(l.state);
const hasSheets = (l: EffectLine): boolean => l.state === "confirmed" || (l.state === "refused" && l.code === "sheets_missing" && l.sheets_out !== 0);

/**
 * The print of this very paper that has come out, whole or in part, although he has closed its line in the foot: closing says that he has
 * read it, not that the sheets are gone. A print of the rest looks at its own only.
 */
export function printed(job: OpenJob): EffectLine | undefined {
  const { desk, input } = job;
  if (typeof input["effect"] === "string") { const l = desk.lineAt(input["effect"]); return l && hasSheets(l) ? l : undefined; }
  const told = [...desk.effects.values()], known = new Set(told.map((l) => l.effect));
  const rows = desk.pupils().filter((p) => p.key === job.subject).flatMap((p) => p.rest).filter((r) => r.part === "effect" && !known.has(r.key)).flatMap((r) => desk.lineAt(r.key) ?? []);
  return [...rows, ...told].filter((l) => l.kind === "print" && l.subject === job.about && l.thing !== "" && l.thing === input["thing"] && l.effect !== input["rest_of"] && hasSheets(l)).at(-1) ?? before(job);
}
/** The same, when only the service knows of it: printed on another day, or before this page was opened. */
function before(job: OpenJob): EffectLine | undefined {
  const b = (job.beside as Beside | undefined)?.already;
  return b && { effect: b.print, kind: "print", job: "print", subject: job.about, thing: String(job.input["thing"] ?? ""), day: b.day, state: "confirmed", code: "", cancel_s: 0, ahead: 0, ask: "nothing", sheets_total: b.sheets ?? 0, stop_printer_first: false, printer: "" };
}
/** The sheets are there and he has not asked for them once more: nothing on this tool may print them a second time. */
export function isOut(job: OpenJob): boolean {
  if (job.edits["to"] === "drive") return false;
  const l = printed(job); return l !== undefined && !isOpen(job.line) && !(job.typed.get("again") === l.effect && job.edits["again"] !== undefined);
}
/** It lies on Drive by his last press; the same press would put it there twice. */
export const lies = (job: OpenJob): boolean => job.line?.kind === "drive" && job.line.state === "confirmed";
/**
 * To Drive instead of to the printer (R44). A print that still waits is taken back first, and only when that is kept does the drawer turn to
 * Drive: there he sees under which name it goes and presses once more, because that is another thing than what he saw here.
 */
function toDrive(job: OpenJob, waiting: EffectLine | undefined): void {
  if (!waiting) { job.set({ to: "drive" }); return; }
  job.onEffect({ do: "cancel", effect: waiting.effect });
  let looks = 0;
  const look = (): void => {
    const l = job.desk.lineAt(waiting.effect);
    if (l?.state === "cancelled") job.set({ to: "drive" });
    // It began in between, or nobody answers: the foot says how the print stands, and nothing goes to Drive.
    else if (l && ["queued", "waiting"].includes(l.state) && ++looks < 200) setTimeout(look, 50);
  };
  look();
}

/** Prints what is missing of a short one, as that was printed: same sides, same colour, same printer. */
export function printRest(job: OpenJob, l: EffectLine): () => void {
  return () => {
    const was = contentOf(l.his) ?? (job.answer?.content as Content | undefined), b = job.beside as Beside | undefined;
    const there = [...(b?.printers ?? []).map((p) => ({ id: p.name, ...p })), ...(b?.found ?? [])].find((p) => p.name === l.printer && p.state !== "away");
    void job.desk.openJob("print", job.subject, { ...job.input, rest_of: l.effect }).then((next) => next?.set({ ...(was?.sides ? { sides: was.sides } : {}), ...(was?.color ? { color: was.color } : {}), ...(there ? { printer: there.id } : {}) }));
  };
}

export function model(job: OpenJob): PrintModel {
  const w = (code: string, fill?: Readonly<Record<string, string | number>>): string => job.desk.word(knows(code) ? code : "not_known", fill);
  const c = job.answer?.content as Content | undefined, b = job.beside as Beside | undefined, line = job.line, up = job.edits["to"] === "drive", there = job.answer?.content as { pupil?: string; title?: string; version?: string } | undefined;
  const loaded = job.answer !== undefined && job.answer.code !== "reading" && Array.isArray(c?.files);
  const was = printed(job), out = isOut(job) ? was : undefined, begun = line !== undefined && ["sending", "uncertain"].includes(line.state);
  const stage: Stage = up || line?.kind === "drive" ? "set" : out ? (out.state === "confirmed" ? "out" : "short") : line?.state === "sending" ? "in" : line?.state === "uncertain" ? "unsure" : "set";
  const off = !loaded ? (job.reading ? "reading" : "being_made_ready") : begun ? line.state : undefined;
  const key = (id: string, text: string, go: () => void, more: Partial<KeyModel> = {}): KeyModel => { const why = off ?? more.off; return { id, text, ...more, ...(why ? { off: why } : {}), go: () => { if (!why) go(); } }; };

  // ---- The sheets ----
  const bound = typeof job.input["rest_of"] === "string", his1 = bound ? {} : job.edits;
  const sides = (his1["sides"] ?? c?.sides ?? USUAL.sides) as Sides, color = (his1["color"] ?? c?.color ?? USUAL.color) as Color, copies = Number(his1["copies"] ?? c?.copies ?? 1);
  // What stands beside names each paper once, so its length is that of one set.
  const perSet = b?.files?.length ?? 0;
  const files = oneSet(loaded ? c!.files! : [], perSet).files.map((f, index): FileModel => ({
    index, title: b?.files[index]?.title?.trim() || f.name.replace(/[.]pdf$/, ""), pages: f.pages, pagesText: f.pages === 1 ? w("print.page_1") : w("print.pages_n", { n: f.pages }), sheets: sheetsOf(f.pages, sides) * copies, previewUrl: job.desk.transport.page(f.sha256, 1), isAnswer: f.role === "answer",
  }));
  const sum = (of: (f: FileModel) => number): number | null => (files.length ? files.reduce((n, f) => n + of(f), 0) : null), answerInside = files.some((f) => f.isAnswer);
  const answerOnly = answerInside && files.every((f) => f.isAnswer) && job.about.startsWith("teacher:");
  const asked = Number(job.typed.get("top") ?? NaN), top = asked < files.length ? asked : Math.max(0, files.findIndex((f) => f.isAnswer));
  const inSets = his1["sets"] === true && files.length > 1 && copies > 1;
  const wayOf = (x: { sides: Sides; color: Color; copies: number; sets: boolean }): string => [w(SIDES_WORD[x.sides]), w(x.color === "color" ? "print.color" : "print.monochrome"), ...(x.copies > 1 ? [w("print.copies_n", { n: x.copies })] : []), ...(x.sets ? [w("print.in_sets")] : [])].join(" · "), way = wayOf({ sides, color, copies, sets: inSets });

  // ---- The printers ----
  const all = [...(b?.printers ?? []).map((p) => ({ id: p.name, ...p })), ...(b?.found ?? [])], twice = (name: string): boolean => all.filter((p) => p.name === name).length > 1;
  const printers = all.map((p): PrinterModel => ({
    id: p.id, name: twice(p.name) ? `${p.name} #${all.filter((x) => x.name === p.name).indexOf(p) + 1}` : p.name || w("not_known"), state: p.state, twoSided: p.twoSided ?? null, color: p.color ?? null,
    ink: (p.ink ?? []).map((i) => ({ name: i.name, percent: i.percent ?? null, text: `${i.name} ${i.percent === undefined ? w("not_known") : `${i.percent}%`}` })),
    lacks: p.state === "away" ? [w(knows(`print.why.${p.whyNot}`) ? `print.why.${p.whyNot}` : "print.state_away")] : [...(p.color === false ? [w("print.only_black")] : []), ...(p.twoSided === false ? [w("print.only_one_sided")] : []), ...(p.state === "busy" ? [w("print.state_busy")] : [])],
  }));
  const own = job.edits["printer"], printerId = typeof own === "string" && own !== "" ? own : bare(job.answer?.recipient ?? ""), printer = printers.find((p) => p.id === printerId) ?? null;
  const printerName = printer?.name ?? (c?.printer && own === undefined ? c.printer : printerId !== "" && !/^p-[0-9a-f]{8}$/.test(printerId) ? printerId : w("not_known"));
  const last = b?.last, lastOne = printers.find((p) => p.id === last), answers = printer !== null && printer.state !== "away";

  const colorKeys = (["color", "monochrome"] as const).map((x) => key(`color:${x}`, w(x === "color" ? "print.color" : "print.b_w"), () => job.set({ color: x }), { selected: color === x }));
  const sidesKeys = (["two-sided-long-edge", "one-sided", "two-sided-short-edge"] as const).map((x) => key(`sides:${x}`, w(x === "two-sided-short-edge" ? "print.flip_up" : SIDES_WORD[x]), () => job.set({ sides: x }), { selected: sides === x }));
  const copyKeys = { less: key("copies:less", w("print.less"), () => job.set({ copies: copies - 1 }), copies <= 1 ? { off: "nothing_changed" } : {}), more: key("copies:more", w("print.more"), () => job.set({ copies: copies + 1 }), copies >= 20 ? { off: "too_many_at_once" } : {}) };

  const setsKey = bound || files.length < 2 || copies < 2 ? null : key("print:sets", w("print.in_sets"), () => { if (inSets) { delete job.edits["sets"]; job.set({}); } else job.set({ sets: true }); }, { selected: inSets });
  const order = inSets ? Array.from({ length: copies }, () => files.map((f) => (f.index < 26 ? String.fromCharCode(65 + f.index) : String(f.index + 1)))) : [];

  const crossed: PrintModel["crossed"] = !loaded || !answers || up ? [] : [
    ...(printer.color === false && color === "color" ? [{ what: "color" as const, text: w("print.cannot_color"), key: bound ? null : key("use:monochrome", w("print.use_monochrome"), () => job.set({ color: "monochrome" })) }] : []),
    ...(printer.twoSided === false && sides !== "one-sided" ? [{ what: "sides" as const, text: w("print.cannot_two_sided"), key: bound ? null : key("use:one-sided", w("print.use_one_sided"), () => job.set({ sides: "one-sided" })) }] : []),
  ];
  const unusedPrinter = loaded && answers && b?.used !== undefined && !b.used.includes(printer.id), again = was !== undefined && !out && !isOpen(line);
  const low = answers ? printer.ink.filter((i) => i.percent !== null && i.percent <= LOW).map((i) => i.text) : [];
  // Only what he pressed on this page is known word for word; of another one that waits nothing is said here.
  const sent = line && ["queued", "waiting"].includes(line.state) && job.tap !== "" && line.effect === effectKey(job.tap) && job.said?.press.do === "request_effect" ? job.said.press : undefined, sentC = sent?.content as Content | undefined;
  const sentSets = oneSet(sentC?.files ?? [], perSet).sets;
  const waiting = sent && sentC?.sides && sentC.color ? [wayOf({ sides: sentC.sides, color: sentC.color, copies: (sentC.copies ?? 1) * sentSets, sets: sentSets > 1 }), ...(bare(sent.recipient) === printerId ? [] : [printers.find((p) => p.id === bare(sent.recipient))?.name ?? w("not_known")])].join(" · ") : "";
  const waits = waiting !== "" && waiting !== way ? w("print.still_waits", { what: waiting }) : "";
  const his = !bound && (color !== USUAL.color || sides !== USUAL.sides || copies !== USUAL.copies || (typeof own === "string" && own !== "" && own !== last && lastOne !== undefined && lastOne.state !== "away"));
  const unusual = !loaded || up ? [] : [
    ...(answerOnly ? [w("print.answer_only")] : []),
    ...(again ? [was.state === "confirmed" && was.sheets_total > 0 ? w("print.once_more_n", { n: was.sheets_total }) : w("print.once_more")] : []),
    ...(b?.came === undefined ? [] : [w("print.rest_only", { n: b.came })]),
    ...(color === "color" ? [] : [w("print.monochrome")]), ...(sides === USUAL.sides ? [] : [w(SIDES_WORD[sides])]), ...(copies > 1 ? [w("print.copies_n", { n: copies })] : []), ...(inSets ? [w("print.in_sets")] : []),
    ...(last === undefined || last === printerId ? [] : [lastOne === undefined ? w("print.other_printer") : lastOne.state === "away" ? w("print.last_away", { printer: lastOne.name }) : w("print.last_was", { printer: lastOne.name })]),
    ...(unusedPrinter ? [w("print.not_used_before")] : []), ...(answers && printer.state === "busy" ? [w("print.after_other")] : []), ...(low.length ? [w("print.ink_low", { ink: low.join(", ") })] : []),
  ];

  // ---- Why not, and what came of it ----
  const code = (line?.state === "refused" ? line.code : undefined) ?? job.answer?.code ?? job.shown?.view.presses[0]?.off;
  const stopWord: Readonly<Record<string, string>> = { answer_key_in_print: "print.way_out_answers", answer_not_known: "answer_not_known", sheet_incomplete: "print.way_out_sheet", sheets_differ: "print.way_out_refresh", pages_differ: "print.way_out_rest", file_missing: "file_missing", printer_away: "print.way_out_printer", printer_missing: "print.way_out_printer",
    "print.drive_pupil_only": "print.drive_pupil_only", "print.drive_one_file": "print.drive_one_file", "print.waits_still": "print.waits_still", "print.on_drive": "print.on_drive", ...(up ? { print_has_begun: "print_has_begun" } : {}) };
  const none = code !== undefined && stopWord[code] === "print.way_out_printer" && !printers.some((p) => p.state !== "away"), said = none ? "print.way_out_none" : code === undefined ? undefined : stopWord[code];
  const stop = said !== undefined && loaded ? { text: w(said), ...(none || code === "sheets_differ" || code === "file_missing" || code === "print.waits_still" ? { key: key("print:read-again", w("read_again"), () => void job.ask(true)) } : {}) } : null;

  // By the service's own clock, when it has told it; the day only when it is another.
  const a = b?.already?.print === out?.effect ? b?.already : undefined, when = a ? [a.at, job.desk.clockAt(a.at)].map((x, i) => (i ? x : dayOf(x) === job.desk.board?.day ? "" : dayOf(x))).filter(Boolean).join(" ") : "";
  let short: PrintModel["short"] = null;
  if (out?.state === "refused") {
    const p = contentOf(out.his) ?? c, n = out.sheets_out, pf = p?.files ?? [], one = oneSet(pf, perSet).files, each = shares(pf, p?.sides ?? sides, p?.copies ?? copies, n ?? 0), first = n === undefined ? undefined : restOf({ files: pf.map((f, i) => ({ ...f, name: String(i) })), sides: p?.sides ?? sides, copies: p?.copies ?? copies }, n)[0], f = pf[Number(first?.name ?? 0)];
    short = { sheetsOut: n ?? null, sheetsTotal: out.sheets_total, left: n === undefined ? null : out.sheets_total - n, previewUrl: f ? job.desk.transport.page(f.sha256, first?.from ?? 1) : "",
      // Of a paper that comes once in each set, all its sets together.
      papers: n === undefined ? [] : one.map((x, index) => { const its = each.filter((_, i) => i % one.length === index); return { index, title: (files.length === one.length && files[index]?.title) || x.name.replace(/[.]pdf$/, ""), out: its.reduce((s, y) => s + y.out, 0), left: its.reduce((s, y) => s + y.of - y.out, 0) }; }) };
  }
  return {
    loaded, stage, open: !begun && !out && !up && job.size !== "phone", files, top, totalPages: sum((f) => f.pages * copies), totalSheets: sum((f) => f.sheets), sides, color, copies, way,
    answerOnly, answerInside, printerId, printerName, printerCard: printer, others: printers.filter((p) => p.id !== printerId).map((p) => ({ printer: p, key: key(`printer:${p.id}`, p.name, () => job.set({ printer: p.id }), p.state === "away" ? { off: "printer_away" } : {}) })),
    colorKeys, sidesKeys, copyKeys, setsKey, order, crossed, bound, waits, unusual,
    asUsual: his ? key("print:as-usual", w("print.as_usual"), () => { delete job.edits["printer"]; delete job.edits["sets"]; job.set({ ...USUAL }); }) : null,
    unusedPrinter, oneCopy: unusedPrinter && copies > 1 ? key("print:one-copy", w("print.one_copy_first"), () => job.set({ copies: 1 })) : null,
    stop, short, out: out ? { sheets: out.state === "confirmed" ? (out.sheets_total > 0 ? out.sheets_total : null) : (out.sheets_out ?? null), text: out.state === "confirmed" && when ? w("print.came_at", { when }) : w(out.state === "confirmed" ? "print.came_all" : out.sheets_out === undefined ? "print.came_unknown" : "print.came_some") } : null,
    again: out ? { id: "print:again", text: w(out.state === "confirmed" ? "print.again" : "print.again_whole"), go: () => { job.typed.set("again", out.effect); job.set({ again: b?.already?.print ?? out.effect }); } } : null,
    never: again ? { id: "print:never-mind", text: w("print.never_mind"), go: () => { job.typed.delete("again"); delete job.edits["again"]; job.set({}); } } : null,
    rest: out && short && !line ? { id: "print:rest", text: w("print_the_rest"), go: printRest(job, out) } : null,
    // While it prints as it should, nothing is said of Drive: "count first" would be wrong advice then. The answers and a sheet of the class do not go there.
    drive: up || out || bound || !loaded || !job.input["student"] || answerInside || line?.kind === "drive" || (begun && line?.state !== "uncertain") ? null
      : { id: "print:drive", text: w("print.drive"), ...(begun ? { off: "print_has_begun" } : files.length > 1 ? { off: "print.drive_one_file" } : {}), go: () => { if (!begun && files.length === 1) toDrive(job, line && ["queued", "waiting"].includes(line.state) ? line : undefined); } },
    upload: up ? { pupil: there?.pupil ?? "", title: there?.title ?? "", version: there?.version ?? "", text: w(lies(job) ? "print.drive_there" : begun || (line?.kind === "drive" && isOpen(line)) ? "print.drive_going" : "print.drive_goes"),
      back: isOpen(line) || lies(job) ? null : key("print:to-printer", w("print.to_printer"), () => { delete job.edits["to"]; job.set({}); }) } : null,
    counted: (c?.came_out ?? []).map((x) => w("print.earlier_came", { n: x.sheets })),
  };
}
