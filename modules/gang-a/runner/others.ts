/**
 * Facts that a job names no reading for (`OpAnswers.others`). Each job that has some is one entry here; the loop of the runner knows none.
 */
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { canonical } from "../contract/canonical.ts";
import type { Call } from "../contract/job/kind.ts";
import { restPlan } from "../contract/job/kinds/print.ts";
import { filesOf, itemFile, paperOf, renderCall, rowCalls, type PrintFile } from "../contract/job/print-item.ts";
import type { Outcome } from "../contract/ops/table.ts";
import type { StoredObject } from "../contract/store/memory.ts";
import { digestOfText, type Files } from "./files.ts";
import type { RunnerStore } from "./store.ts";

export interface OtherParts { store: Pick<RunnerStore, "get" | "fn">; files: Files; now: () => number; addresses: Readonly<Record<string, string>>; prints: () => ReadonlySet<string>; ask: (c: Call) => Promise<Outcome> }
/** A thing of a print that is no paper: the report on a book, by its key. */
const REPORT = "report:";
type Of = (input: unknown, p: OtherParts) => Promise<Record<string, unknown>>;

interface Sheet { name: string; sha256: string; pages: number; role: "student" | "answer" | "test"; answers?: "known" | "unknown"; /** The name of the paper or of the book, as he knows it. */ title?: string }
/** `papers`: several of one pupil, in printed order, as one print (contract R60). */
const printInput = z.object({ subject: z.string(), thing: z.string(), paper: z.string().optional(), papers: z.array(z.string()).max(40).optional(), rest_of: z.string().optional() });
const pdfs = z.looseObject({ pdfs: z.array(z.looseObject({ role: z.string().optional(), outputPath: z.string(), sha256: z.string(), pages: z.number().nullable() })) });
const clinicItems = z.looseObject({ studentItem: z.looseObject({ exam_list: z.array(z.looseObject({ lecture_key: z.union([z.string(), z.number()]) })) }) });
const approved = z.object({ files: z.array(z.object({ name: z.string(), sha256: z.string(), pages: z.number(), role: z.literal("answer").optional() })), sides: z.enum(["one-sided", "two-sided-long-edge", "two-sided-short-edge"]), copies: z.number() });
/** Why there is no file, for the page to say; no list of files would only say that one is missing. */
class No extends Error { constructor(readonly code: string, /** Nobody answered, so it says nothing about the paper. */ readonly away = false, readonly items: readonly string[] = []) { super(code); } }
const noOf = (o: Exclude<Outcome, { is: "ok" }>): No => new No("code" in o ? o.code : "read_failed", o.is !== "refused" && o.is !== "drift" ? true : "away" in o && o.away === true);

/** Rendered once while this process lives: a second rendering of the same paper would have another digest than the one he looks at. `whole`: made with every answer it is to hold. */
const rendered = new Map<string, { sheets: Sheet[]; whole: boolean }>();

/** The file of items as `edu-ops` renders it, from the very rows of these items in their order (contract R50). True when each row brings its answer. */
async function writeItems(f: Extract<PrintFile, { by: "items" }>, to: string, p: OtherParts): Promise<boolean> {
  const answers: unknown[] = [];
  for (const c of rowCalls(f.items)) { const o = await p.ask(c); if (o.is !== "ok") throw noOf(o); answers.push(o.data); }
  const made = itemFile(f.title, f.items, answers);
  if (!made.ok) throw new No(made.code, false, made.items);
  p.files.write(to, made.text);
  return made.answered;
}
/** `forHim`: his copy, with the answers: an exam has one of its own, from the same rows; any other paper has a sheet of the answers beside it. */
async function sheetsOf(f: PrintFile, forHim: boolean, p: OtherParts): Promise<Sheet[]> {
  const presets = f.by === "items" && f.exam && forHim ? (["teacher"] as const) : (["student"] as const), all: Sheet[] = [];
  for (const preset of presets as readonly ("student" | "teacher")[]) {
    const beside = forHim && f.by === "items" && !f.exam, name = (f.by === "items" ? `items-${digestOfText(canonical(f)).slice(0, 12)}` : f.by === "attempt" ? f.attempt : f.number).replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 60), key = canonical([f, preset, beside]);
    const kept = rendered.get(key), had = kept?.sheets.every((x) => p.files.has(x.sha256)) ? kept : undefined;
    let done = had?.sheets;
    // His copy that was made without the answers is made anew once the rows bring them.
    if (!had?.whole) {
      const dir = p.files.dir(`render-${name}`);
      try {
        const rows = join(dir, "items.json"), answered = f.by === "items" && (await writeItems(f, rows, p).catch((e: unknown) => { if (had && e instanceof No) return false; throw e; }));
        if (had && !answered) { all.push(...had.sheets); continue; }
        const o = await p.ask(renderCall(f, rows, join(dir, "sheet.pdf"), preset, beside && answered)), r = o.is === "ok" ? pdfs.safeParse(o.data) : null;
        if (!r?.success) throw o.is === "ok" ? new No("read_failed") : noOf(o);
        done = r.data.pdfs.filter((x) => existsSync(x.outputPath) && x.pages !== null).map((x): Sheet => {
          // A sheet of answers beside is made only when each row brought its answer; the copy of an exam is made either way, and says what is so.
          const answer = x.role === "answer" || preset === "teacher", all = preset !== "teacher" || answered;
          return { name: `${name}${answer ? "-answers" : ""}.pdf`, sha256: p.files.keep(x.outputPath), pages: x.pages!, role: answer ? "answer" : "student", ...(answer ? { answers: all ? ("known" as const) : ("unknown" as const) } : {}) };
        });
        if (done.length) rendered.set(key, { sheets: done, whole: answered || !forHim || f.by !== "items" });
      } finally { p.files.remove(dir); }
    }
    all.push(...(done ?? []));
  }
  return all;
}
/**
 * The answers of a clinic whose rows do not bring them all: from its attempt on the LMS, and only when that one has the very same items
 * in the same order, for under another number would stand the answer of another item.
 */
async function answersOf(o: StoredObject, p: OtherParts): Promise<Sheet[]> {
  const paper = paperOf(o);
  if (paper.clinicAttempt === "" || paper.items.length === 0 || paper.kind === "exam" || paper.kind === "daily_test") return [];
  const there = await p.ask({ op: "pdf.clinic_items", input: { attempt: paper.clinicAttempt } });
  if (there.is !== "ok") { const no = noOf(there); if (no.away) throw no; return []; }
  if (canonical(clinicItems.safeParse(there.data).data?.studentItem.exam_list.map((x) => String(x.lecture_key)) ?? []) !== canonical(paper.items)) return [];
  return (await sheetsOf({ by: "attempt", papers: [paper.key], title: paper.title, attempt: paper.clinicAttempt }, true, p)).filter((f) => f.role === "answer");
}
/** The report on a book, from the file that he put on Drive: nothing is rendered a second time. */
async function reportOf(key: string, p: OtherParts): Promise<Sheet[]> {
  const subject = key.split("|", 1)[0]!, last = (p.store.fn("sql_last_effect", { kind: "drive", subject, thing: key }) as { key: string }[]).map((r) => p.store.get("effect", r.key))[0];
  const c = last ? z.object({ file: z.string(), sha256: z.string() }).safeParse(JSON.parse(String(last.props["content"]))).data : undefined;
  if (!c || !p.files.has(c.sha256)) return [];
  const pages = await pagesIn(p.files.path(c.sha256));
  const edition = p.store.get("book_edition", key.slice(subject.length + 1))?.props["label"];
  return pages === null ? [] : [{ name: c.file, sha256: c.sha256, pages, role: "student", ...(typeof edition === "string" ? { title: edition } : {}) }];
}
async function pagesIn(path: string): Promise<number | null> {
  const p = Bun.spawn(["pdfinfo", path], { stdin: "ignore", stdout: "pipe", stderr: "ignore" }), n = /^Pages:\s+(\d+)$/m.exec(await new Response(p.stdout).text())?.[1];
  return n === undefined ? null : Number(n);
}

/** Minimal valid 1-page blank PDF so an odd range in a two-sided rest print gets a blank back (366 review). */
export function blankPdf(width = 595, height = 842): string {
  const objects = [
    "1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n",
    "2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n",
    `3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width} ${height}] >>\nendobj\n`,
  ];
  let out = "%PDF-1.4\n";
  const offsets: number[] = [0];
  for (const obj of objects) { offsets.push(Buffer.byteLength(out, "ascii")); out += obj; }
  const xrefAt = Buffer.byteLength(out, "ascii");
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i < offsets.length; i++) out += `${String(offsets[i]!).padStart(10, "0")} 00000 n \n`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefAt}\n%%EOF\n`;
  return out;
}

/** What did not come out of the printer, as one new file: the plan can only count whole files. */
async function rest(effect: string, p: OtherParts): Promise<Sheet[]> {
  const o = p.store.get("effect", effect), c = o ? approved.safeParse(JSON.parse(String(o.props["content"]))).data : undefined;
  if (!o || !c) return [];
  // By its place and not by its name: two files may have one name. Each range begins on a new sheet on two-sided prints.
  const parts = restPlan({ ...c, files: c.files.map((f, i) => ({ ...f, name: String(i) })) }, Number(o.props["sheets_out"] ?? 0));
  if (!parts.length || c.files.some((f) => !p.files.has(f.sha256))) return [];
  const dir = mkdtempSync(join(tmpdir(), "gang-a-rest-"));
  try {
    const run = async (...argv: string[]): Promise<boolean> => (await Bun.spawn(argv, { stdin: "ignore", stdout: "ignore", stderr: "ignore" }).exited) === 0;
    const pages: string[] = [];
    for (const [n, r] of parts.entries()) {
      const f = c.files[Number(r.name)]!;
      if (!(await run("pdfseparate", "-f", String(r.from), "-l", String(r.to), p.files.path(f.sha256), join(dir, `${n}-%d.pdf`)))) return [];
      for (let i = r.from; i <= r.to; i++) pages.push(join(dir, `${n}-${i}.pdf`));
      if (r.blankAfter) {
        const blankPath = join(dir, `${n}-blank.pdf`);
        writeFileSync(blankPath, blankPdf(), { mode: 0o600 });
        pages.push(blankPath);
      }
    }
    const out = join(dir, "rest.pdf");
    if (!(await run("pdfunite", ...pages, out))) return [];
    const answer = c.files.some((f) => f.role === "answer");
    const title = ((o.props["papers"] ?? []) as { native_key: string }[]).map((x) => p.store.get("paper", x.native_key)?.props["title"]).filter((t) => typeof t === "string").join(", ");
    return [{ name: "rest.pdf", sha256: p.files.keep(out), pages: pages.length, role: answer ? "answer" : "student", ...(answer ? { answers: "known" as const } : {}), ...(title ? { title } : {}) }];
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

/** What the PC found, kept for a minute; and whether the printer that `edu-ops` takes by itself answers. */
const listed = z.looseObject({ printers: z.array(z.looseObject({ id: z.string().nullable(), name: z.string().nullable(), default: z.boolean().nullish(), usable: z.boolean(), twoSided: z.boolean().nullish(), color: z.boolean().nullish(), whyNot: z.looseObject({ code: z.string() }).nullish(), ink: z.array(z.looseObject({ name: z.string(), percent: z.number().nullable() })).nullish() })) });
type Listed = z.infer<typeof listed>["printers"];
const FOUND_MS = 60_000;
const found = new WeakMap<Files, { at: number; printers: Listed | null }>();
/** The card of a printer: what it did not say is absent, never no and never 0. */
interface Card { twoSided?: boolean; color?: boolean; ink?: { name: string; percent?: number }[]; whyNot?: string }
interface PrinterNow extends Card { name: string; state: "ready" | "busy" | "away" }
const cardOf = (x: Listed[number]): Card => ({
  ...(typeof x.twoSided === "boolean" ? { twoSided: x.twoSided } : {}), ...(typeof x.color === "boolean" ? { color: x.color } : {}),
  ...(x.ink ? { ink: x.ink.map((i) => ({ name: i.name, ...(i.percent === null ? {} : { percent: i.percent }) })) } : {}), ...(x.whyNot ? { whyNot: x.whyNot.code } : {}),
});
/**
 * The printers with an address of this host. `found`: those that only answered to the search, by their id (contract R39); they stand
 * apart, because only edu-ops knows where they are.
 */
async function printersOf(p: OtherParts): Promise<{ printers: PrinterNow[]; found: (Card & { id: string; name: string; state: "ready" | "away" })[] }> {
  const names = Object.keys(p.addresses).filter((n) => n.startsWith("printer:")), busy = p.prints();
  let had = found.get(p.files);
  // The search takes up to ten seconds and stands in the line of the printer: while a print of ours is on its way, that is known already.
  if ([...busy].every((n) => !n.startsWith("printer:")) && (!had || p.now() - had.at > FOUND_MS)) {
    const o = await p.ask({ op: "print.printers", input: {} });
    found.set(p.files, had = { at: p.now(), printers: o.is === "ok" ? listed.safeParse(o.data).data?.printers ?? null : null });
  }
  // An answer names no address, so only the one printer of this host can be told from it. Of the others `edu-ops` says it before the first sheet.
  const own = names.length === 1 ? had?.printers?.find((x) => x.default === true) : undefined;
  return {
    printers: names.map((n) => ({ name: n.slice("printer:".length), state: busy.has(n) ? "busy" : own && !own.usable ? "away" : "ready", ...(own ? cardOf(own) : {}) })),
    found: (had?.printers ?? []).flatMap((x) => (x.id === null || x.default === true ? [] : [{ id: x.id, name: x.name ?? x.id, state: x.usable ? "ready" as const : "away" as const, ...cardOf(x) }])),
  };
}

const OTHERS: Readonly<Record<string, Of>> = {
  print: async (raw, p) => {
    const q = printInput.safeParse(raw);
    if (!q.success) return {};
    // A sheet of answers never goes into one print with the sheets of pupils (R43): his copy is a print of its own, of `teacher:`.
    const { subject, thing, paper, papers, rest_of } = q.data, forClass = /^(class|teacher):./.test(subject), forHim = /^teacher:./.test(subject);
    if (rest_of !== undefined) return { files: await rest(rest_of, p), ...(await printersOf(p)) };
    const files: Sheet[] = [], names = new Set<string>(), add = (f: Sheet): void => {
      if ((f.role === "answer") !== forHim) return;
      if (!names.has(f.sha256)) files.push(f);
      names.add(f.sha256);
    };
    try {
      if (thing.startsWith(REPORT)) (await reportOf(thing.slice(REPORT.length), p)).forEach(add);
      else {
        const objects = (papers ?? (forClass ? thing.split(",") : [paper ?? thing])).map((k) => p.store.get("paper", k.trim()));
        // One that the store does not have must not be left out of a pile without a word.
        if (forClass && objects.length > 1 && objects.includes(null)) throw new No("file_missing");
        // Of his class each is a sheet of its own; the numbers of one pupil's papers run on.
        const groups = forClass ? objects.map((o) => [o]) : [objects];
        for (const g of groups) {
          if (g.some((o) => o === null)) continue;
          const r = filesOf(g.map((o) => paperOf(o!)));
          if (!r.ok) throw new No(r.code);
          const made: Sheet[] = [];
          for (const f of r.files) {
            const title = f.papers.map((k) => paperOf(g.find((o) => o!.key === k)!).title).join(", ");
            made.push(...(await sheetsOf(f, forHim, p)).map((x) => ({ ...x, title })));
          }
          made.forEach(add);
          if (forHim && !made.some((f) => f.role === "answer")) (await answersOf(g[0]!, p)).forEach((f) => add({ ...f, title: paperOf(g[0]!).title }));
        }
      }
    } catch (e) { if (!(e instanceof No)) throw e; return { files: [], code: e.code, ...(e.away ? { away: true } : {}), ...(e.items.length ? { items: e.items } : {}) }; }
    return { files, ...(await printersOf(p)) };
  },
};
/** Facts by name; with a `code` there are none, and it says why. */
export const othersOf: (job: string, input: unknown, p: OtherParts) => Promise<Record<string, unknown>> = (job, input, p) => (Object.hasOwn(OTHERS, job) ? OTHERS[job]!(input, p) : Promise.resolve({}));
