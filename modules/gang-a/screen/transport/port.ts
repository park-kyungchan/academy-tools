/** What the page needs of the other side. Two kinds exist: the service (`http.ts`) and the invented class (`invented.ts`). */
import type { AsideTap, Board, BookUnit, JobAnswer, jobAsk, PressAnswer, ServerEvent, Settings, View } from "../../contract/messages/api.ts";
import type { Press } from "../../contract/messages/press.ts";
import type { z } from "zod";

export interface JobShown { view: View; /** The invented class shows an example that belongs to no pupil on the board. */ example: boolean; /** What the service said beside the view: the press for exactly this draft, and why there is none. */ answer?: JobAnswer }
/** The input, all that he changed, and the size it is drawn for. */
export type JobAsk = z.infer<typeof jobAsk>;
/** Somebody is on the line and cannot serve this, the store being away for one. It is no answer, and yet not "no line". */
export class ServiceSaid extends Error { constructor(readonly route: string, readonly status: number) { super(`${route} ${status}`); } }

/** A call that finds no one on the line throws; an answer, also a refusal, never does. */
export interface Transport {
  board(part: 1 | 2): Promise<Board>;
  book(edition: string): Promise<BookUnit[]>;
  press(p: Press, options?: { keepalive?: boolean }): Promise<PressAnswer>;
  outbox(taps: readonly Press[], options?: { keepalive?: boolean }): Promise<PressAnswer[]>;
  /** His word on a press that was put aside; gives back those that are left. */
  aside(tap: string, then: "again" | "let_go"): Promise<AsideTap[]>;
  /** The bytes of a photo, before the press that names them (`keep_photo`). It returns also when the service does not take them; the press then says so. */
  putPhoto(digest: string, file: Blob): Promise<void>;
  /** The address of a photo that the service keeps. */
  photo(digest: string): string;
  /** Whether somebody is on the line. */
  here(): Promise<void>;
  /** The changes of one lesson part. `line` tells when the stream is there again and when it broke. Returns how to stop. */
  events(part: 1 | 2, after: number, on: (e: ServerEvent) => void, line: (here: boolean) => void): () => void;
  job(kind: string, ask: JobAsk): Promise<JobShown>;
  /** "Read today" and the pupil he opened (contract R57); without a pupil the lesson part of today. Gives back how the readings stand now, his press already among them (R94); each change after that comes by the events. One that gives nothing leaves all of it to the events. */
  read(student?: string, again?: boolean): Promise<Board["results"] | void>;
  /** The address of a picture on the service itself: an item as a card, or one page of a file. The page asks no other address. */
  card(item: string): string;
  page(digest: string, n: number): string;
  settings(): Promise<Settings>;
  keepSettings(s: Settings): Promise<void>;
}
