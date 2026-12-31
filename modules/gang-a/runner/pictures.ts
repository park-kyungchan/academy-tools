/**
 * Pictures for his page (G17 of jobs.md): a page of a file that he is to look at, and the card of an item. The page itself asks no
 * foreign address, so the card is fetched here, once, and kept.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { z } from "zod";
import type { Call } from "../contract/job/kind.ts";
import type { Outcome } from "../contract/ops/table.ts";
import type { Files } from "./files.ts";

const DOTS = "110", MOST = 5 * 1024 * 1024, WAIT_MS = 20_000;
/** Default card host matching `edu-ops` (`ITEM_CARD_STORAGE_ORIGIN`) and contract recordings. */
export const DEFAULT_CARD_HOSTS: readonly string[] = ["storage.studyq.net"];
const rows = z.looseObject({ items: z.array(z.looseObject({ lectureKey: z.string(), cardUrl: z.string().nullish() })) });
/** What a browser shows, by its first bytes; an SVG could hold a script and is none of them. */
const isPicture = (b: Uint8Array): boolean => { const at = Buffer.from(b.subarray(0, 12)).toString("latin1"); return at.startsWith("\x89PNG\r\n\x1a\n") || at.startsWith("\xff\xd8\xff") || at.startsWith("GIF8") || (at.startsWith("RIFF") && at.endsWith("WEBP")); };
const no = (code: string, away = false): Outcome => ({ is: "refused", code, ...(away ? { away: true as const } : {}) });

export interface PicturesParts { files: Files; ask: (c: Call) => Promise<Outcome>; cardHosts?: readonly string[]; fetch?: (url: string, init?: RequestInit) => Promise<Response> }
export class Pictures {
  readonly #hosts: ReadonlySet<string>;
  constructor(readonly p: PicturesParts) {
    this.#hosts = new Set((p.cardHosts ?? DEFAULT_CARD_HOSTS).map((h) => h.toLowerCase()));
  }

  /** One page of a file by its digest, as PNG. */
  async page(digest: string, n: number): Promise<Uint8Array | Outcome> {
    const { files } = this.p;
    if (!files.has(digest)) return no("file_missing");
    const dir = mkdtempSync(join(tmpdir(), "gang-a-page-"));
    try {
      const p = Bun.spawn(["pdftoppm", "-png", "-r", DOTS, "-f", String(n), "-l", String(n), "-singlefile", files.path(digest), join(dir, "p")], { stdin: "ignore", stdout: "ignore", stderr: "ignore", timeout: WAIT_MS, killSignal: "SIGKILL" });
      const at = join(dir, "p.png");
      // Beyond the last page the program ends well or not, by its version, and writes nothing.
      return (await p.exited) === 0 && existsSync(at) ? new Uint8Array(readFileSync(at)) : no("file_missing");
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }
  /** The card of an item. An item never changes, so what was fetched once stays. */
  async card(item: string): Promise<Uint8Array | Outcome> {
    const dir = join(dirname(this.p.files.kept), "cards"), at = join(dir, item);
    if (existsSync(at)) return new Uint8Array(readFileSync(at));
    const o = await this.p.ask({ op: "item.rows", input: { items: [item] } });
    if (o.is !== "ok") return o;
    const url = rows.safeParse(o.data).data?.items.find((r) => r.lectureKey === item)?.cardUrl ?? "";
    let parsed: URL;
    try { parsed = new URL(url); } catch { return no("file_missing"); }
    if (parsed.protocol !== "https:" || parsed.port !== "" || parsed.username !== "" || parsed.password !== "" || !this.#hosts.has(parsed.hostname.toLowerCase())) return no("file_missing");
    try {
      const init = { redirect: "error", signal: AbortSignal.timeout(WAIT_MS), headers: { "accept-encoding": "identity" }, decompress: false } as RequestInit;
      const r = await (this.p.fetch ?? ((u, i) => fetch(u, i)))(url, init);
      const enc = (r.headers.get("content-encoding") ?? "").trim().toLowerCase();
      if (!r.ok || (enc !== "" && enc !== "identity")) { await r.body?.cancel(); return no("file_missing"); }
      const body = new Uint8Array(await r.arrayBuffer());
      if (body.length > MOST || !isPicture(body)) return no("file_missing");
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      writeFileSync(`${at}.next`, body, { mode: 0o600 });
      renameSync(`${at}.next`, at);
      return body;
    } catch { return no("not_known_yet", true); }
  }
}
