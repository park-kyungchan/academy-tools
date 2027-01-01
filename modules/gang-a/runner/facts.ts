/**
 * What the service may ask, and nothing that changes anything outside: readings and renderings of edu-ops (its class says which), the facts of
 * a job that no reading gives, pictures, and the results of a pupil, which go into the store (contract R57). One request is one line of JSON
 * over a socket that only our own account can open.
 */
import { chmodSync, existsSync, rmSync } from "node:fs";
import { basename, join } from "node:path";
import { z } from "zod";
import { call, type Run } from "../contract/job/carry-out.ts";
import type { Call } from "../contract/job/kind.ts";
import { describeOp, OP_IDS, type OpId, type Outcome } from "../contract/ops/table.ts";
import type { Files } from "./files.ts";
import { placeOf, type Log } from "./log.ts";
import { othersOf, type OtherParts } from "./others.ts";
import { Pictures } from "./pictures.ts";
import { RANK, resourceOf, type Rank, type Turns } from "./resources.ts";
import { Results, type ResultsParts } from "./results.ts";
import type { Says } from "./says.ts";
import type { RunnerStore } from "./store.ts";

export const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,80}$/;
const name = z.string().regex(NAME);
/** Paths are named, not given: `view` is one draft, and a file is a name in its directory. `paths` says which members of the input are such names. */
export const factsAsk = z.discriminatedUnion("ask", [
  z.strictObject({ ask: z.literal("op"), view: name, op: z.enum(OP_IDS as [OpId, ...OpId[]]), input: z.record(z.string(), z.unknown()), paths: z.array(z.string()).max(10), files: z.record(name, z.string().max(1_000_000)), gives: z.literal("text").optional() }),
  z.strictObject({ ask: z.literal("others"), job: name, input: z.unknown() }),
  z.strictObject({ ask: z.literal("results"), student: z.string().min(1).max(200), books: z.array(z.strictObject({ course: z.string(), book: z.string() })).max(20), fresh: z.boolean().optional() }),
  z.strictObject({ ask: z.literal("films"), student: z.string().min(1).max(200), fresh: z.boolean().optional() }),
  z.strictObject({ ask: z.literal("page"), digest: z.string().regex(/^[0-9a-f]{64}$/), n: z.number().int().min(1).max(999) }),
  z.strictObject({ ask: z.literal("card"), item: z.string().regex(/^[0-9]{1,20}$/) }),
  z.strictObject({ ask: z.literal("wake") }),
]);
export type FactsAsk = z.input<typeof factsAsk>;
/** A view that nobody has asked for so long is over. */
const VIEW_MS = 15 * 60_000;

export interface FactsParts extends Omit<OtherParts, "ask" | "store"> {
  store: RunnerStore; run: Run; files: Files; turns: Turns; says: Says; log: Log; now: () => number;
  /** Our own small file on how far each pupil is read, and the runner that says when nothing of his is due. */ results: string; quiet: () => Promise<void>;
  /** Ends a resting pause in the runner loop right away when a press asked for an effect. */ wake?: () => void;
  /** Host names from which item cards may be fetched over HTTPS. */ cardHosts?: readonly string[];
  /** Tests only. */ books?: NonNullable<ResultsParts["books"]>; fetch?: (url: string, init?: RequestInit) => Promise<Response>;
}

export class Facts {
  readonly #views = new Map<string, { dir: string; at: number }>();
  readonly #results: Results; readonly #pictures: Pictures;
  constructor(readonly p: FactsParts) {
    this.#results = new Results({ store: p.store, now: p.now, log: p.log, file: p.results, quiet: p.quiet, ask: (c) => this.#call(c, RANK.behind), ...(p.books ? { books: p.books } : {}) });
    this.#pictures = new Pictures({ files: p.files, ask: (c) => this.#call(c), ...(p.cardHosts ? { cardHosts: p.cardHosts } : {}), ...(p.fetch ? { fetch: p.fetch } : {}) });
  }

  /** The outcome of a reading or of a look at a file of ours, or the facts by name. */
  async answer(raw: unknown): Promise<unknown> {
    const q = factsAsk.safeParse(raw);
    if (!q.success) return { is: "refused", code: "input_invalid" } satisfies Outcome;
    if (q.data.ask === "wake") { this.p.wake?.(); return { ok: true }; }
    if (q.data.ask === "results") return await this.#results.read(q.data);
    if (q.data.ask === "films") return await this.#results.films(q.data);
    if (q.data.ask === "page") return await this.#pictures.page(q.data.digest, q.data.n);
    if (q.data.ask === "card") return await this.#pictures.card(q.data.item);
    if (q.data.ask === "others") return await othersOf(q.data.job, q.data.input, { ...this.p, ask: (c) => this.#call(c) });
    const { op, view, input, paths, files, gives } = q.data;
    const asked = describeOp(op);
    if (!["read", "render"].includes(asked.class) && !asked.looks) return { is: "refused", code: "not_yours" } satisfies Outcome;
    if (paths.some((k) => typeof input[k] !== "string" || !NAME.test(input[k]))) return { is: "refused", code: "input_invalid" } satisfies Outcome;
    const dir = this.#dir(view), at = Object.fromEntries(paths.map((k) => [k, join(dir, String(input[k]))]));
    // A path that is not named as one would reach outside the directory of the view.
    if (Object.entries(input).some(([k, v]) => !paths.includes(k) && JSON.stringify(v).includes('"/'))) return { is: "refused", code: "input_invalid" } satisfies Outcome;
    for (const [n, text] of Object.entries(files)) this.p.files.write(join(dir, n), text);
    const o = await this.#call({ op, input: { ...input, ...at }, ...(gives ? { gives } : {}) });
    if (o.is === "ok" && describeOp(op).class === "render") this.#keep(o.data, dir);
    return o;
  }
  /** One reading in its turn: between two effects, never within one, and behind each that is due. */
  async #call(c: Call, rank: Rank = RANK.awaited): Promise<Outcome> {
    const { run, files, turns, says, log, now } = this.p, from = now(), resource = resourceOf(c.op), looks = describeOp(c.op).looks;
    const ask = (): Promise<Outcome> => call(c, { run, readFile: (p) => files.read(p), unlocked: new Set() });
    // One that only looks at a file of ours takes no turn of the LMS and says nothing about it.
    const o = looks ? await ask() : await turns.take(resource, ask, rank);
    if (resource === "lms" && !looks) says.heard(o);
    log("told", { op: c.op, code: "code" in o ? o.code : o.is, ms: now() - from });
    return o;
  }
  /** A rendered file lies ready by its digest, should he approve it. */
  #keep(data: unknown, dir: string): void {
    const one = z.looseObject({ outputPath: z.string() }), r = z.union([z.looseObject({ pdfs: z.array(one) }), one]).safeParse(data);
    for (const f of !r.success ? [] : "pdfs" in r.data ? r.data.pdfs as { outputPath: string }[] : [r.data as { outputPath: string }]) { const at = join(dir, basename(f.outputPath)); if (existsSync(at)) this.p.files.keep(at); }
  }
  #dir(view: string): string {
    const { files, now } = this.p;
    for (const [k, v] of this.#views) if (now() - v.at > VIEW_MS) { files.remove(v.dir); this.#views.delete(k); }
    const v = this.#views.get(view) ?? { dir: files.dir(`view-${view}`), at: 0 };
    this.#views.set(view, v);
    v.at = now();
    return v.dir;
  }
  close(): void { for (const v of this.#views.values()) this.p.files.remove(v.dir); this.#views.clear(); }
}

/** Only our own account can open the socket (mode 0600, in a directory that systemd makes for the service). */
export function listen(facts: Facts, socket: string, log: Log): { stop: () => Promise<void> } {
  rmSync(socket, { force: true });
  const server = Bun.serve({
    unix: socket,
    async fetch(req, self) {
      // A rendering takes minutes in which nothing is said.
      self.timeout(req, 0);
      try {
        const a = await facts.answer(await req.json());
        return a instanceof Uint8Array ? new Response(a as Uint8Array<ArrayBuffer>) : Response.json(a);
      } catch (e) { log("failed", { code: placeOf(e) }); return Response.json({ is: "refused", code: "not_known_yet", away: true } satisfies Outcome); }
    },
  });
  chmodSync(socket, 0o600);
  return { stop: async () => { await server.stop(true); rmSync(socket, { force: true }); facts.close(); } };
}
