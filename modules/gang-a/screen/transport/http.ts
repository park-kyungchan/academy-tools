/** The service of the contract, over the line of the tailnet. Every answer is read by the contract's own form. */
import { bytesIn } from "../../contract/bounds.ts";
import { asideAnswer, board, book, event, jobAnswer, outboxAnswer, pressAnswer, readAnswer, ROUTES, settings, type AsideTap, type Board, type BookUnit, type PressAnswer, type ServerEvent, type Settings } from "../../contract/messages/api.ts";
import type { Press } from "../../contract/messages/press.ts";
import { ServiceSaid, type JobAsk, type JobShown, type Transport } from "./port.ts";

/** Longer than this and he is told that there is no line; the press stays and goes again. */
const NO_ANSWER_MS = 20_000;
/** Keepalive bodies must stay strictly under the browser's 64 KiB cap (leave headroom for headers). */
const KEEPALIVE_MAX_BYTES = 60 * 1024;
const FIRST_RETRY_MS = 1000, LONGEST_RETRY_MS = 10_000;

/** Of the browser's own `EventSource`; tests bring one that behaves like it. */
export interface Stream { onopen: (() => void) | null; onerror: (() => void) | null; onmessage: ((m: { data: unknown }) => void) | null; readonly readyState: number; close(): void }
const GIVEN_UP = 2;

export class Service implements Transport {
  /** `day`: another day than today, by his address (`?day=2027-01-11`). */
  constructor(readonly base = "", readonly day = "", readonly stream: (url: string) => Stream = (url) => new EventSource(url) as unknown as Stream) {}

  async #ask(route: keyof typeof ROUTES, o: { fill?: string; query?: string; body?: unknown; also?: readonly number[]; keepalive?: boolean } = {}): Promise<unknown> {
    const [method, path] = ROUTES[route];
    const body = o.body === undefined ? undefined : JSON.stringify(o.body);
    const keepalive = Boolean(o.keepalive && body !== undefined && bytesIn(body) < KEEPALIVE_MAX_BYTES);
    const r = await fetch(this.base + path.replace(/:\w+/, encodeURIComponent(o.fill ?? "")) + (o.query ?? ""), {
      method,
      signal: AbortSignal.timeout(NO_ANSWER_MS),
      ...(keepalive ? { keepalive: true } : {}),
      ...(body === undefined ? {} : { body, headers: { "content-type": "application/json" } }),
    });
    if (!r.ok && !o.also?.includes(r.status)) throw new ServiceSaid(route, r.status);
    return r.status === 204 ? undefined : r.json();
  }
  #which(part: 1 | 2): string { return `?part=${part}${this.day ? `&day=${this.day}` : ""}`; }
  /** Without a day the service answers for its own today; the clock of a phone decides nothing. */
  async board(part: 1 | 2): Promise<Board> { return board.parse(await this.#ask("board", { query: this.#which(part) })); }
  async book(edition: string): Promise<BookUnit[]> { return book.parse(await this.#ask("book", { fill: edition })).units; }
  /** A question, a refusal and "not kept" are answers, each with a status of its own (`HTTP_OF`). */
  async press(p: Press, options?: { keepalive?: boolean }): Promise<PressAnswer> { return pressAnswer.parse(await this.#ask("press", { body: p, also: [409, 422, 503], ...(options?.keepalive ? { keepalive: true } : {}) })); }
  async outbox(taps: readonly Press[], options?: { keepalive?: boolean }): Promise<PressAnswer[]> { return outboxAnswer.parse(await this.#ask("outbox", { body: { taps }, ...(options?.keepalive ? { keepalive: true } : {}) })).answers; }
  async aside(tap: string, then: "again" | "let_go"): Promise<AsideTap[]> { return asideAnswer.parse(await this.#ask("aside", { body: { tap, then } })).aside; }
  async here(): Promise<void> { await this.#ask("health"); }
  async putPhoto(digest: string, file: Blob): Promise<void> {
    const [method, path] = ROUTES.photo, r = await fetch(this.base + path.replace(":digest", digest), { method, body: file, signal: AbortSignal.timeout(NO_ANSWER_MS) });
    // No picture, or too large: sending it again would not help, and the press is answered `file_missing`.
    if (!r.ok && r.status !== 413 && r.status !== 422) throw new ServiceSaid("photo", r.status);
  }
  photo(digest: string): string { return this.base + ROUTES.photo_read[1].replace(":digest", encodeURIComponent(digest)); }

  /**
   * The browser comes back by itself when a line breaks, but gives up for good when it is answered with anything else
   * than a stream, and that is what the proxy does while the service is down. So the page then opens a new one and says
   * where it was.
   */
  events(part: 1 | 2, after: number, on: (e: ServerEvent) => void, line: (here: boolean) => void): () => void {
    let s: Stream, broken = false, closed = false, last = after, wait = FIRST_RETRY_MS, timer: ReturnType<typeof setTimeout> | undefined;
    const open = (): void => {
      s = this.stream(`${this.base}${ROUTES.events[1]}${this.#which(part)}&after=${last}`);
      s.onopen = () => { wait = FIRST_RETRY_MS; if (broken) { broken = false; line(true); } };
      s.onerror = () => {
        if (closed) return;
        if (!broken) { broken = true; line(false); }
        if (s.readyState === GIVEN_UP) { s.close(); clearTimeout(timer); timer = setTimeout(open, wait); wait = Math.min(LONGEST_RETRY_MS, wait * 2); }
      };
      s.onmessage = (m) => {
        const e = event.safeParse(JSON.parse(m.data as string));
        if (!e.success) return;
        last = Math.max(last, e.data.seq);
        on(e.data);
      };
    };
    open();
    return () => { closed = true; clearTimeout(timer); s.close(); };
  }
  async read(student?: string, again?: boolean): Promise<Board["results"]> {
    const a = readAnswer.safeParse(await this.#ask("read", { body: { ...(student === undefined ? {} : { student }), ...(again ? { again: true } : {}) } }));
    // Somebody answered and it is not the form of the contract: that is no broken line, and asking again would bring the same.
    if (!a.success) throw new ServiceSaid("read", 200);
    return a.data.results;
  }
  card(item: string): string { return this.base + ROUTES.card[1].replace(":item", encodeURIComponent(item)); }
  page(digest: string, n: number): string { return this.base + ROUTES.page[1].replace(":digest", encodeURIComponent(digest)).replace(":n", String(n)); }
  async job(kind: string, ask: JobAsk): Promise<JobShown> { const answer = jobAnswer.parse(await this.#ask("job", { fill: kind, body: ask })); return { view: answer.view, example: false, answer }; }
  async settings(): Promise<Settings> { return settings.parse(await this.#ask("settings_read")); }
  async keepSettings(s: Settings): Promise<void> { await this.#ask("settings_write", { body: s }); }
}
