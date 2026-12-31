/**
 * What changed, told to every open page. Each event has the next number; a page that was away names the last one
 * it saw and gets the rest, or the whole board when the rest is gone. The numbers begin at the clock, so a page
 * from before a restart can never take a new number for one it knows.
 */
import type { ServerEvent } from "../contract/messages/api.ts";

export interface Scope { day: string; part: 1 | 2 }
type Without<T> = T extends unknown ? Omit<T, "seq"> : never;
export type Told = Without<ServerEvent>;

interface Kept { seq: number; text: string; scope: Scope | undefined; teacher: string | undefined }
interface Page { scope: Scope; teacher: string; /** It named no day: it shows today, whichever day that is. */ today: boolean; out: ReadableStreamDefaultController<Uint8Array> }

const REMEMBER = 2000;
/** A page that takes nothing for so long, a phone in a pocket, is let go; it comes back and says where it was. */
const BEHIND_BYTES = 4 * 2 ** 20;
const same = (a: Scope, b: Scope): boolean => a.day === b.day && a.part === b.part;
const bytes = new TextEncoder();
const frame = (seq: number, e: Told): string => `id: ${seq}\ndata: ${JSON.stringify({ ...e, seq })}\n\n`;

export class Events {
  #seq: number;
  #today: string;
  #daySeq = 0;
  readonly #kept: Kept[] = [];
  readonly #pages = new Set<Page>();
  constructor(start: number, today = "") { this.#seq = start; this.#today = today; }
  get seq(): number { return this.#seq; }
  get pages(): number { return this.#pages.size; }
  watched(s: Scope): boolean { return [...this.#pages].some((p) => same(p.scope, s)); }
  scopes(): Scope[] { return [...new Map([...this.#pages].map((p) => [`${p.scope.day}|${p.scope.part}`, p.scope])).values()]; }

  /** Without a scope it goes to everyone; with a teacher only to the pages of this one. */
  tell(e: Told, scope?: Scope, teacher?: string): void {
    const text = frame(++this.#seq, e);
    this.#kept.push({ seq: this.#seq, text, scope, teacher });
    if (this.#kept.length > REMEMBER) this.#kept.shift();
    for (const p of this.#pages) if ((!scope || same(p.scope, scope)) && (teacher === undefined || p.teacher === teacher)) this.#send(p, text);
  }
  /** Advances the day boundary so unnamed-"today" pages reconnecting from an earlier day get the new day's full board. */
  day(today: string): void {
    if (this.#today === today) return;
    if (this.#today !== "") this.#daySeq = ++this.#seq;
    this.#today = today;
  }
  /** All that this page missed since `after`, or null when that is not known any more. */
  missed(after: number, scope: Scope, teacher: string, today = false): string[] | null {
    if (today && after < this.#daySeq) return null;
    if (after > this.#seq || after < (this.#kept[0]?.seq ?? this.#seq + 1) - 1) return null;
    return this.#kept.filter((k) => k.seq > after && (!k.scope || same(k.scope, scope)) && (k.teacher === undefined || k.teacher === teacher)).map((k) => k.text);
  }
  /** What only this page is told; it takes no number, so nobody else misses one. */
  frame(e: Told): string { return frame(this.#seq, e); }

  /** A new day has begun: the pages that show today show this one from now on. Gives back their boards, which they have to be told. */
  turn(day: string): Scope[] {
    this.day(day);
    const turned = [...this.#pages].filter((p) => p.today && p.scope.day !== day);
    for (const p of turned) p.scope = { ...p.scope, day };
    return [...new Map(turned.map((p) => [p.scope.part, p.scope])).values()];
  }
  open(scope: Scope, teacher: string, first: readonly string[], today = false): ReadableStream<Uint8Array> {
    let page: Page;
    return new ReadableStream<Uint8Array>({
      start: (out) => {
        page = { scope, teacher, today, out };
        this.#pages.add(page);
        this.#send(page, `retry: 1000\n\n${first.join("")}`);
      },
      cancel: () => { this.#pages.delete(page); },
    }, new ByteLengthQueuingStrategy({ highWaterMark: BEHIND_BYTES }));
  }
  /** Keeps the line open through the proxy, and finds the pages that are gone. */
  beat(): void { for (const p of this.#pages) this.#send(p, ":\n\n"); }
  close(): void { for (const p of [...this.#pages]) this.#drop(p); }

  #send(p: Page, text: string): void {
    if ((p.out.desiredSize ?? 0) <= 0) return this.#drop(p);
    try { p.out.enqueue(bytes.encode(text)); } catch { this.#drop(p); }
  }
  #drop(p: Page): void {
    this.#pages.delete(p);
    try { p.out.close(); } catch { /* it was closed from the other side */ }
  }
}
