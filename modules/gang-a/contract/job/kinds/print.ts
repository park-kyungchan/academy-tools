/** Finished files onto paper. He approves files, printer and the number of sheets; an unclear print waits for his count. */
import { z } from "zod";
import { EFFECT_RULES } from "../../effect/rules.ts";
import { PUPILS, TODAY } from "../../invented/class.ts";
import type { View } from "../../messages/api.ts";
import type { Outcome } from "../../ops/table.ts";
import { effect, job, type Fixture, type Seen, type Sending } from "../kind.ts";
import { dataOf, inLine, main, objectOf, planned, sha, show, text, toWhom } from "../parts.ts";

/** `answers`: for a sheet of answers, whether it holds them all. Whoever rendered it must say so; silence is no answer. */
const file = z.object({ name: z.string().regex(/^[A-Za-z0-9._-]{1,80}\.pdf$/), sha256: sha, pages: z.number().int().min(1), role: z.enum(["student", "answer", "test"]), answers: z.enum(["known", "unknown"]).optional(), title: z.string().optional() });
const content = z.strictObject({
  /** A sheet of answers says so in what he approves, so that the runner can refuse it too. */
  files: z.array(z.strictObject({ name: z.string(), sha256: sha, pages: z.number().int().min(1), role: z.literal("answer").optional() })).min(1).max(40), sheets: z.number().int().min(1),
  sides: z.enum(["one-sided", "two-sided-long-edge", "two-sided-short-edge"]), color: z.enum(["color", "monochrome"]), copies: z.number().int().min(1).max(20),
  /** The name of a printer that was found by the search, as he saw it when he chose it: the recipient holds only its id (R39). */
  printer: z.string().min(1).max(100).optional(),
  /** His count of earlier prints of these papers that nobody could settle, by the names in the refusal `print_earlier_unclear` (R39). */
  came_out: z.array(z.strictObject({ print: z.string().regex(/^[0-9a-f]{12}-[0-9]{1,3}-[0-9a-f]{4}$/), sheets: z.number().int().min(0).max(9999) })).min(1).max(40).optional(),
  /** One more set of a paper that has come out: of which print, when it came and how many sheets. Without it such a paper is stopped. */
  again: z.strictObject({ print: z.string().min(1).max(100), at: z.string(), sheets: z.number().int().optional() }).optional(),
});
type Content = z.infer<typeof content>;
/** The same file on Drive instead of on paper (R44): into the folder of the pupil, by his name, which stands in no log. */
const upload = z.strictObject({
  files: z.array(z.strictObject({ name: z.string(), sha256: sha, pages: z.number().int().min(1) })).length(1),
  pupil: z.string().min(1).max(120), title: z.string().min(1).max(120), version: z.string().regex(/^v[0-9]{1,3}$/),
});
type Upload = z.infer<typeof upload>;
const DRIVE = "drive:papers";
/** A title as the uploader takes it: one line, no sign that means something in a path, and no dash at its head. */
const fileTitle = (s: string): string => s.replace(/[^\p{L}\p{N} .,()+~_-]+/gu, " ").replace(/\s+/g, " ").replace(/^[\s.-]+/, "").trim().slice(0, 60) || "paper";
type Sides = Content["sides"];
/** One that was found is named by its id; every other name has an address in the settings of the host, or there is no such printer. */
const FOUND = /^p-[0-9a-f]{8}$/;
const idOf = (recipient: string): string | null => { const n = recipient.replace(/^printer:/, ""); return FOUND.test(n) ? n : null; };
/** Never none of the two: edu-ops would take the printer of the host (S/print.ts:153), and its schema of the call refuses that too. */
const byWhat = (e: Pick<Sending<unknown>, "recipient" | "settings">): { printer_id: string } | { printer: string | undefined } => { const id = idOf(e.recipient); return id ? { printer_id: id } : { printer: e.settings[e.recipient] }; };
const placed = (f: { name: string }, i: number): string => `${i + 1}-${f.name}`;
/** For him, and for no pupil: only such a print may hold the answers, and it holds nothing else (R43). */
const forTeacher = (subject: string): boolean => /^teacher:./.test(subject);
/** Answers where they may not be: for anybody but him, or in one print with a file without them. */
const keyOut = (subject: string, files: readonly { role?: string | undefined }[]): boolean => files.some((f) => f.role === "answer") && (!forTeacher(subject) || files.some((f) => f.role !== "answer"));
const sheetsOf = (pages: number, sides: Sides): number => (sides === "one-sided" ? pages : Math.ceil(pages / 2));
/**
 * What is still missing when only `out` sheets of a print came out: ranges of pages in printed order, one copy after the other. The
 * service cuts them into ONE new file, so the plan counts it like any other; "print 2 sheets of this file" does not exist there.
 */
export function restOf(p: { files: readonly { name: string; pages: number; sha256?: string | undefined; role?: string | undefined }[]; sides: Sides; copies: number }, out: number): { name: string; from: number; to: number }[] {
  const rest: { name: string; from: number; to: number }[] = [];
  let left = out;
  for (let copy = 0; copy < p.copies; copy++) for (const f of p.files) {
    const gone = Math.min(left, sheetsOf(f.pages, p.sides)), from = gone * (p.sides === "one-sided" ? 1 : 2) + 1;
    left -= gone;
    if (from <= f.pages) rest.push({ name: f.name, from, to: f.pages });
  }
  return rest;
}
/** Each range of a two-sided rest print begins on a new sheet; an odd range before another gets a blank back. */
export function restPlan(p: { files: readonly { name: string; pages: number; sha256?: string | undefined; role?: string | undefined }[]; sides: Sides; copies: number }, out: number): { name: string; from: number; to: number; blankAfter: boolean }[] {
  const parts = restOf(p, out);
  return parts.map((r, i) => ({ ...r, blankAfter: p.sides !== "one-sided" && i < parts.length - 1 && (r.to - r.from + 1) % 2 === 1 }));
}
/** Exact page count of a cut rest PDF, including blank backs inserted between ranges for two-sided prints. */
export function restPageCount(parts: readonly { from: number; to: number }[], sides: Sides): number {
  return parts.reduce((n, r, i) => {
    const len = r.to - r.from + 1;
    const blank = sides !== "one-sided" && i < parts.length - 1 && len % 2 === 1 ? 1 : 0;
    return n + len + blank;
  }, 0);
}
const number = z.union([z.string(), z.number()]).nullish();
const status = z.looseObject({
  batches: z.array(z.looseObject({ jobs: z.array(z.looseObject({ state: z.string(), ippJobId: number })).optional() })).optional(), batchUnknown: z.string().optional(),
  printerOfBatch: z.looseObject({ is: z.string() }).optional(), printerJobs: z.looseObject({ notCompleted: z.array(z.looseObject({ jobId: number, name: z.string().nullish() })) }).optional(),
});
/** Has the printer ended? It never says how many sheets came out, so "ended" is only the moment at which he can count (R51). */
export function atPrinter(seen: readonly Outcome[], e: Pick<Sending<unknown>, "approve" | "recipient">): Seen {
  const first = dataOf(seen, 0, status), asked = e.approve !== "" && first?.batchUnknown === undefined, a = asked ? first : dataOf(seen, e.approve ? 1 : 0, status);
  // Only the batch knows the address of a printer that was found; without it nobody can ask there, so he switches it off and counts.
  if (!asked && idOf(e.recipient)) return { is: "cannot_tell", why: "printer_may_still_print" };
  // No list of jobs is no empty list: the printer is away, or another one has its address now.
  if (!a?.printerJobs || a.printerOfBatch?.is === "another") return { is: "again", code: "printer_not_reachable" };
  const sent = asked ? (a.batches ?? []).flatMap((b) => b.jobs ?? []) : [], ids = sent.flatMap((j) => (j.ippJobId === undefined || j.ippJobId === null ? [] : [String(j.ippJobId)]));
  // Sent without an answer: that file may be any job there, so any job counts.
  const any = !asked || sent.length === 0 || sent.some((j) => (j.ippJobId === undefined || j.ippJobId === null) && j.state !== "queued");
  const open = a.printerJobs.notCompleted.some((j) => any || j.name?.startsWith("edu-ops-") || (j.jobId !== undefined && j.jobId !== null && ids.includes(String(j.jobId))));
  return open ? { is: "again", code: "still_printing" } : { is: "cannot_tell", why: "how_many_sheets" };
}
const input = z.object({ subject: z.string().min(1), student: z.string().optional(), day: z.string(), thing: z.string().min(1), paper: z.string().optional(),
  /** All papers of one pupil that go out together, in printed order; `thing` is the first (R60). */ papers: z.array(z.string().min(1)).min(1).max(40).optional(), /** The effect of which this prints the rest. */ rest_of: z.string().optional() })
  .refine((i) => i.papers === undefined || (i.papers[0] === i.thing && new Set(i.papers).size === i.papers.length && (i.paper === undefined || i.paper === i.thing)), { path: ["papers"], message: "the first is the thing, and each is there once" });
const papersOf = (i: Pick<Input, "paper" | "papers">): string[] => i.papers ?? (i.paper ? [i.paper] : []);
/** Optional card facts reported by `print.printers` (R40). Absent means unknown, never false or 0. */
const card = {
  twoSided: z.boolean().optional(),
  color: z.boolean().optional(),
  ink: z.array(z.object({ name: z.string(), percent: z.number().optional() })).optional(),
  whyNot: z.string().optional(),
};
/** The rendered files, the printers with an address of this host, and those that only answered to the search (`found`); all come from the service, not from the store. */
const facts = z.object({
  files: z.array(file),
  printers: z.array(z.object({ name: z.string(), state: z.enum(["ready", "busy", "away"]), ...card })),
  found: z.array(z.object({ id: z.string().regex(FOUND), name: z.string(), state: z.enum(["ready", "away"]), ...card })).default([]),
  before: objectOf({ content: z.string(), sheets_out: z.number().optional(), state: z.string(), settled_at: z.string().optional() }).optional(),
  /** The newest confirmed print of this very thing. */
  already: z.array(z.object({ key: z.string(), day: z.string(), content: z.string(), settled_at: z.string() })).optional(),
  last_print: z.array(z.object({ key: z.string(), day: z.string(), recipient: z.string(), content: z.string(), settled_at: z.string() })).optional(),
  printers_used: z.array(z.object({ printer: z.string() })).optional(),
  /** Read only when it goes to Drive: whose folder, what of it lies there already, and what is still on its way to a printer. */
  pupil: objectOf({ name: z.string() }).optional(),
  on_drive: z.array(z.object({ content: z.string() })).optional(),
  open: z.array(z.object({ kind: z.string(), subject: z.string(), thing: z.string(), state: z.string() })).optional(),
});
const shownCard = { name: z.string(), state: z.enum(["ready", "busy", "away"]), ...card };
/** Shown beside the draft (K8), never approved. `used`: printers of these that sheets came out of; `last`: that of the last confirmed print; `came`: with `rest_of`, what came out of the first print; `already`: the print by which this paper has come out. */
const beside = z.object({
  files: z.array(z.object({ title: z.string().optional(), answers: z.enum(["known", "unknown"]).optional() })),
  printers: z.array(z.object(shownCard)), found: z.array(z.object({ id: z.string(), ...shownCard })),
  used: z.array(z.string()).optional(), last: z.string().optional(), came: z.number().int().optional(),
  already: z.object({ print: z.string(), day: z.string(), at: z.string(), sheets: z.number().int().optional() }).optional(),
});
export type Beside = z.infer<typeof beside>;
const cardOf = (p: z.infer<z.ZodObject<typeof shownCard>>): z.infer<z.ZodObject<typeof shownCard>> => ({
  name: p.name.slice(0, 60), state: p.state, ...(p.twoSided === undefined ? {} : { twoSided: p.twoSided }), ...(p.color === undefined ? {} : { color: p.color }),
  ...(p.ink ? { ink: p.ink.slice(0, 8).map((i) => ({ name: i.name.slice(0, 40), ...(i.percent === undefined ? {} : { percent: i.percent }) })) } : {}), ...(p.whyNot === undefined ? {} : { whyNot: p.whyNot }),
});
/** `printer`: the name of one with an address, or the id of one that was found. Absent: pick the last confirmed printer if it answers (R39). */
const edits = z.object({ printer: z.string().optional(), came_out: content.shape.came_out, copies: z.number().int().min(1).max(20).default(1), sides: content.shape.sides.default("two-sided-long-edge"), color: content.shape.color.default("color"),
  /** He wants one more set of a paper that has come out: the key of that print, so that another one in between stops it again. */ again: z.string().max(100).optional(),
  /** Whole sets, one after the other: A B A B (R100 of jobs.md). */ sets: z.literal(true).optional(),
  /** On Drive instead of on paper. */ to: z.literal("drive").optional() });
/** So many files one print takes, as `content` and `print.plan` have it. */
const MOST_FILES = 40;
type Input = z.infer<typeof input>; type Facts = z.infer<typeof facts>; type Edits = z.infer<typeof edits>;

const clinic = { name: "clinic.pdf", sha256: "7".repeat(64), pages: 3, role: "student" as const };
const base: Fixture<Input, Facts, Edits> = {
  input: { subject: PUPILS.mira.key, student: PUPILS.mira.key, day: TODAY, thing: "c-try", paper: "c-try" }, facts: { files: [clinic], printers: [{ name: "bench", state: "ready" }], found: [] },
  edits: { printer: "bench", copies: 1, sides: "two-sided-long-edge", color: "color" }, stops: [], effect: "print", ends: "confirmed",
};
/** The print by which this paper has come out. For the rest of a short print only one after that: a whole set before it was another. */
const cameBy = (f: Facts): Beside["already"] => {
  const a = f.already?.[0];
  if (!a || (f.before && a.settled_at <= (f.before.props.settled_at ?? ""))) return undefined;
  let sheets: unknown;
  try { sheets = (JSON.parse(a.content) as { sheets?: unknown } | null)?.sheets; } catch { /* how many is not known */ }
  return { print: a.key, day: a.day, at: a.settled_at, ...(typeof sheets === "number" && Number.isInteger(sheets) ? { sheets } : {}) };
};
const pickPrinter = (f: Facts, chosen?: string): string => {
  if (chosen !== undefined && chosen !== "") return chosen;
  const answers = (id: string): boolean => {
    const p = FOUND.test(id) ? f.found.find((x) => x.id === id) : f.printers.find((x) => x.name === id);
    return p !== undefined && p.state !== "away";
  };
  const lastRaw = f.last_print?.[0]?.recipient.replace(/^printer:/, "");
  if (lastRaw && answers(lastRaw)) return lastRaw;
  return f.printers.find((x) => x.state === "ready")?.name ?? f.found.find((x) => x.state === "ready")?.id
    ?? f.printers.find((x) => x.state !== "away")?.name ?? f.found.find((x) => x.state !== "away")?.id ?? "";
};

/** The draft of the upload. Never while the print may still come out: then he would have it twice (R44). */
function toDrive(i: Input, f: Facts): { content: Upload; stops: string[] } {
  const one = f.files[0], open = (f.open ?? []).find((o) => o.kind === "print" && o.subject === i.subject && o.thing === i.thing);
  let there: Partial<Upload> | null = null;
  try { there = JSON.parse(f.on_drive?.[0]?.content ?? "null") as Partial<Upload> | null; } catch { /* then the uploader says that the name is taken */ }
  const same = there?.files?.[0]?.sha256 !== undefined && there.files[0].sha256 === one?.sha256, version = Number(/^v([0-9]+)$/.exec(there?.version ?? "")?.[1] ?? 0) + (same ? 0 : 1);
  return {
    content: { files: f.files.map(({ name, sha256, pages }) => ({ name, sha256, pages })), pupil: f.pupil?.props.name ?? "", title: fileTitle(one?.title ?? one?.name.replace(/[.]pdf$/, "") ?? ""), version: `v${Math.max(1, version)}` },
    stops: [
      ...(one ? [] : ["file_missing"]), ...(f.files.some((x) => x.role === "answer") ? ["answer_key_in_print"] : []),
      ...(i.student === undefined || !f.pupil?.props.name ? ["print.drive_pupil_only"] : []), ...(f.files.length > 1 || i.rest_of ? ["print.drive_one_file"] : []),
      ...(open ? [open.state === "sending" || open.state === "uncertain" ? "print_has_begun" : "print.waits_still"] : []), ...(same ? ["print.on_drive"] : []),
    ],
  };
}

const viewPrint = (c: Content, recipient: string, stops: readonly string[], size: "pc" | "phone"): View => show(size, "print", [
    { is: "list", word: "files", lines: c.files.map((f) => ({ text: `${f.name}, ${f.pages}${f.role ? `, ${f.role}` : ""}`, ...(f.role ? { mark: "warn" as const } : {}) })) }, text("sheets", String(c.sheets)), toWhom(recipient),
    // What he knows it by; the id beside it tells two of one name apart.
    ...(c.printer ? [text("printer_name", c.printer)] : []), ...(c.came_out ? [{ is: "list" as const, word: "came_out_before", lines: c.came_out.map((c) => ({ text: `${c.print}: ${c.sheets}` })) }] : []),
    ...(c.again ? [text("print_once_more", [c.again.at, c.again.sheets].filter((x) => x !== undefined).join(", "))] : []),
    text("print_way", inLine(c.sides, c.color, c.copies)),
  ], [{ ...main("print_n_sheets", "request_effect", stops), fill: { n: c.sheets } }]);
/** `file` is the title under which it lies there; the uploader puts the pupil's name before it and the version behind it. */
const viewUpload = (c: Upload, size: "pc" | "phone", stops: readonly string[]): View => show(size, "print", [
  { is: "list", word: "files", lines: c.files.map((f) => ({ text: `${f.name}, ${f.pages}` })) }, toWhom(DRIVE), text("pupils", c.pupil), text("file", c.title), text("version", c.version),
], [main("put_on_drive", "request_effect", stops)]);

export default job<Input, Facts, Edits, never>({
  id: "print", input, facts, edits,
  // Files are rendered by `pdf.clinic` or `pdf.paper` when the paper is ready, and printers looked for by the service.
  reads: (i, _dir, e) => [
    { name: "last_print", from: "store", fn: "sql_last_effect", args: { kind: "print", subject: "" } },
    { name: "printers_used", from: "store", fn: "sql_printers_used", args: {} },
    { name: "already", from: "store", fn: "sql_last_effect", args: { kind: "print", subject: i.subject, thing: i.thing } },
    ...(i.rest_of ? [{ name: "before", from: "object" as const, type: "effect", key: i.rest_of }] : []),
    ...(e.to === "drive" ? [
      ...(i.student ? [{ name: "pupil", from: "object" as const, type: "student", key: i.student }] : []),
      { name: "on_drive", from: "store" as const, fn: "sql_last_effect", args: { kind: "drive", subject: i.subject, thing: i.thing } }, { name: "open", from: "store" as const, fn: "sql_effects_open", args: {} },
    ] : []),
  ],
  derive: (i, f, asked) => {
    if (asked.to === "drive") return { subject: i.subject, ...(i.student ? { student: i.student } : {}), thing: i.thing, day: i.day, recipient: DRIVE, base: "", decisions: [], sittings: [], ...toDrive(i, f) } as never;
    const old = f.before ? content.safeParse(JSON.parse(f.before.props.content)).data : undefined;
    // The rest belongs to sheets that lie there: it has their sides and their colour, and is one file cut from all copies.
    const e = i.rest_of && old ? { ...asked, sides: old.sides, color: old.color, copies: 1 } : asked, came = cameBy(f), again = came && e.again === came.print;
    const perCopy = f.files.reduce((n, x) => n + sheetsOf(x.pages, e.sides), 0);
    // Sets are written out: the files stand in the order in which they come, so count, rest and what he approves need no second rule.
    const wanted = e.sets && f.files.length > 1 ? e.copies : 1, tooMany = wanted > 1 && f.files.length * wanted > MOST_FILES, sets = tooMany ? 1 : wanted;
    const chosen = pickPrinter(f, e.printer);
    const other = f.found.find((p) => p.id === chosen), printer = FOUND.test(chosen) ? other : f.printers.find((p) => p.name === chosen);
    // His count of the first print says which pages are missing, with blank backs between odd ranges on two-sided; a file with other pages is not the rest.
    const missing = old ? restPageCount(restOf(old, f.before?.props.sheets_out ?? 0), old.sides) : 0;
    return {
      subject: i.subject, ...(i.student ? { student: i.student } : {}), thing: i.thing, day: i.day, recipient: `printer:${chosen}`, base: "", decisions: [], sittings: [],
      content: { files: Array.from({ length: sets }, () => f.files.map(({ name, sha256, pages, role }) => ({ name, sha256, pages, ...(role === "answer" ? { role } : {}) }))).flat(), sheets: perCopy * e.copies, sides: e.sides, color: e.color, copies: e.copies / sets, ...(other ? { printer: other.name.slice(0, 100) || other.id } : {}), ...(e.came_out?.length ? { came_out: e.came_out } : {}), ...(again ? { again: { print: came.print, at: came.at, ...(came.sheets === undefined ? {} : { sheets: came.sheets }) } } : {}) },
      stops: [
        ...(f.files.length ? [] : ["file_missing"]), ...(tooMany ? ["too_many_at_once"] : []), ...(i.rest_of && (f.before?.props.state !== "refused" || missing === 0 || f.files.reduce((n, x) => n + x.pages, 0) !== missing) ? ["pages_differ"] : []), ...(printer ? (printer.state === "away" ? ["printer_away"] : []) : ["printer_missing"]),
        // Never change colour or both sides silently (R40): stop until he chooses what the printer can do.
        ...(printer && printer.state !== "away" && printer.color === false && e.color === "color" ? ["print.no_color"] : []),
        ...(printer && printer.state !== "away" && printer.twoSided === false && e.sides !== "one-sided" ? ["print.no_two_sided"] : []),
        // Never in the packet of a pupil, by whatever it is named: subject, pupil or the paper of a pupil.
        ...(keyOut(i.subject, f.files) || (f.files.some((x) => x.role === "answer") && (i.student !== undefined || papersOf(i).length > 0)) ? ["answer_key_in_print"] : []),
        ...(f.files.some((x) => x.role === "answer" && x.answers !== "known") ? ["answer_not_known"] : []),
        // It lies there already (R41): a second set only when he asks for one.
        ...(came && !again ? ["print.printed_already"] : []),
      ],
    } as never;
  },
  // What he sees of the printers and papers and does not approve. Files by their place in the content; cut to fit the bound, because a long title must not stop a print.
  beside: (_d, f): Beside => ({
    files: f.files.map((x) => ({ ...(x.title ? { title: x.title.slice(0, 60) } : {}), ...(x.answers ? { answers: x.answers } : {}) })),
    printers: f.printers.map(cardOf), found: f.found.slice(0, 20).map((p) => ({ id: p.id, ...cardOf(p) })),
    ...(f.printers_used ? { used: [...new Set(f.printers_used.map((x) => x.printer.replace(/^printer:/, "")))].filter((n) => f.printers.some((p) => p.name === n) || f.found.some((p) => p.id === n)) } : {}),
    ...(f.last_print?.[0] ? { last: f.last_print[0].recipient.replace(/^printer:/, "") } : {}),
    ...(f.before?.props.sheets_out === undefined ? {} : { came: f.before.props.sheets_out }),
    ...(cameBy(f) ? { already: cameBy(f)! } : {}),
  }),
  besideShape: beside,
  effects: [effect<Content>({
    kind: "print", rule: EFFECT_RULES.print, content,
    // Without an address edu-ops would take the printer of the host (S/print.ts:153).
    host: (e) => (keyOut(e.subject, e.content.files) ? "answer_key_in_print" : idOf(e.recipient) || e.settings[e.recipient] ? null : "printer_missing"),
    // Files of two pupils may have one name (seen on 2026-12-21): the place in the list keeps them apart.
    places: (e) => e.content.files.map((f, i) => ({ name: placed(f, i), sha256: f.sha256 })),
    prepare: (e) => [{ op: "print.plan", input: { files: e.content.files.map((f, i) => `${e.dir}/${placed(f, i)}`), ...byWhat(e), ...(e.content.came_out ? { came_out: e.content.came_out } : {}), sides: e.content.sides, color: e.content.color, copies: e.content.copies, out: `${e.dir}/plan.json` } }],
    // The files themselves are compared by `place`; here pages and sheets must be those he approved.
    found: (answers, e) => {
      const a = z.looseObject({ totals: z.looseObject({ sheets: z.number(), pages: z.number() }) }).safeParse(answers.at(-1));
      return a.success && a.data.totals.sheets === e.content.sheets && // Both totals of edu-ops hold every copy (S/print.ts:969).
        a.data.totals.pages === e.content.copies * e.content.files.reduce((n, f) => n + f.pages, 0) ? planned(answers) : { is: "stop", code: "sheets_differ" };
    },
    act: (e, approve) => ({ op: "print.apply", input: { plan: `${e.dir}/plan.json`, approve, ...byWhat(e) } }),
    gave: (a) => ({ batch: z.looseObject({ planSha256: sha }).safeParse(a).data?.planSha256 ?? "" }),
    // The jobs AT the printer: our own queue knows what it sent, and nobody brings it up to date once the call is dead. The second reading
    // is without the batch, for the case that edu-ops does not know it; then any open job counts. One that was found has no address here: edu-ops asks at the address that the batch went to.
    look: (e) => (idOf(e.recipient) ? (e.approve ? [{ op: "print.at_printer" as const, input: { batch: e.approve } }] : []) : [...(e.approve ? [e.approve] : []), ""].map((batch) => ({ op: "print.at_printer" as const, input: { ...(batch ? { batch } : {}), printer: e.settings[e.recipient] } }))),
    looked: atPrinter,
  }), effect<Upload>({
    kind: "drive", rule: EFFECT_RULES.drive, content: upload,
    // As the book report does it: no plan and no gate there, `sending` is the only guard, and only he can tell what became of an unclear one.
    places: (e) => e.content.files.map((f, i) => ({ name: placed(f, i), sha256: f.sha256 })),
    prepare: () => [], found: () => ({ is: "ready", base: "", approve: "" }),
    act: (e) => ({ op: "drive.upload", input: { file: `${e.dir}/${placed(e.content.files[0]!, 0)}`, name: e.content.pupil, title: e.content.title, version: e.content.version, day: e.day } }),
    gave: (a) => ({ file: z.looseObject({ driveFileId: z.string() }).safeParse(a).data?.driveFileId ?? "" }),
    look: () => [], looked: () => ({ is: "cannot_tell", why: "not_known_there" }),
  })],
  unseen: ["files.*.sha256", "again.print"],
  view: ({ content: c, ...d }, size) => (d.recipient === DRIVE ? viewUpload(c as Upload, size, d.stops) : viewPrint(c as Content, d.recipient, d.stops, size)),
  press: (i, { content: c, ...d }) => ({ do: "request_effect", kind: d.recipient === DRIVE ? "drive" : "print", subject: d.subject, student: d.student, thing: d.thing, day: d.day, recipient: d.recipient, content: c, base: d.base, papers: papersOf(i), sheets_total: d.recipient === DRIVE ? 0 : (c as Content).sheets, sees: [] }),
  fixtures: {
    ok: { ...base, facts: { ...base.facts, files: [{ ...clinic, pages: 2 }] } },
    refused: { ...base, facts: { files: [{ ...clinic, pages: 2 }, { ...clinic, name: "clinic-answer.pdf", role: "answer", answers: "known" }], printers: [], found: [], already: [{ key: "e-tap-before", day: TODAY, content: '{"sheets":2}', settled_at: "2027-01-11T08:00:00.000Z" }] }, edits: { ...base.edits, came_out: [{ print: "abababababab-1-0f3c", sheets: 1 }], again: "e-tap-before" }, stops: ["printer_missing", "answer_key_in_print"], ends: "refused" },
    drift: { ...base, facts: { ...base.facts, files: [{ ...clinic, pages: 1 }], found: [{ id: "p-0a1b2c3d", name: "Hall", state: "ready" }] }, edits: { ...base.edits, printer: "p-0a1b2c3d" }, ends: "refused" },
    unverified: { ...base, facts: { ...base.facts, files: [{ ...clinic, pages: 2 }] }, ends: "uncertain" },
  },
});
