/**
 * The only door between the page and the device it runs on. Each function answers "here" or "not here"; the
 * page shows the second as plainly as the first and never asks which phone it is (his, P1). A new phone, or
 * the Android shell, is another object of this form. device/check.ts refuses a device call anywhere else.
 */
import type { Press } from "../messages/press.ts";

export type NotHere = { here: false; why: "no_such_thing" | "not_allowed" | "failed" | "given_up" };
export type Here<T = unknown> = ({ here: true } & T) | NotHere;

export interface Shape {
  /** CSS pixels of the window, not of the device. */
  width: number; height: number;
  /** `half`: folded like a small laptop, so the sheet goes above and the keys below. `unknown`: the browser does not say. */
  fold: "flat" | "half" | "unknown";
}

export interface DevicePort {
  /** The camera or a file, as the device offers it. The digest is the key under which the service keeps it. */
  photo(): Promise<Here<{ file: Blob; digest: string; taken_at: string }>>;
  /**
   * His summary, spoken, as text. Never a recording: no sound is kept or sent by us (his, S4). The browser may send
   * the sound to its maker for the recognition; that is why the page says so before the first use.
   */
  voice(language: "ko-KR" | "en-US", heard: (text: string, final: boolean) => void, /** The recognition failed or stopped after it began; what was heard stays. */ failed?: (why: NotHere["why"]) => void, /** The browser stopped listening by itself; called at most once, and when omitted `failed("given_up")` tells it instead. */ ended?: () => void): Here<{ stop: () => void }>;
  /** Outside the page. The text never holds a pupil's name, because a locked screen shows it. */
  notice(title: string, text: string): Promise<Here>;
  shape(): Shape;
  onShape(changed: (s: Shape) => void): () => void;
  /** Keeps the screen on during a lesson; the device may end it, so the page asks again when it is seen again. */
  wake(): Promise<Here<{ release: () => void }>>;
  /** Text for another program, such as the counselling app. "Not here": the page shows the text selected, to be copied by hand. */
  copy(text: string): Promise<Here>;
  online(): boolean;
  onOnline(back: () => void): () => void;
  /** Bytes the service does not have yet, such as a photo, by their SHA-256; like the taps they outlive a closed page. */
  files: {
    keep(digest: string, file: Blob): Promise<Here>;
    get(digest: string): Promise<Here<{ file: Blob }>>;
    drop(digest: string): Promise<Here>;
  };
  /** Taps the service has not yet kept. They outlive a closed page; `not here` means that the page must say so. */
  taps: {
    /** One that lies there already stays in its place and is from now on as it is given here: what it saw may be another meanwhile. `holdUntil` (epoch ms) keeps a take-back moment on disk across tabs. */
    keep(p: Press, holdUntil?: number): Promise<Here>;
    /** In the order in which he pressed. `holdUntil` holds any take-back deadlines kept with them. */
    all(): Promise<Here<{ taps: Press[]; holdUntil?: Readonly<Record<string, number>> }>>;
    /** Only after the service answered `kept`, or he dismissed a refusal. */
    drop(tap: string): Promise<Here>;
  };
  /**
   * One board, the last one of today, so that a page opened without its server shows it; there is never a second one. A device without this part
   * shows none. What may be in it, and when it goes, says screen/kept-day.ts.
   */
  board?: {
    keep(kept: object): Promise<Here>;
    /** `kept` is null when nothing lies there. */
    get(): Promise<Here<{ kept: unknown }>>;
    drop(): Promise<Here>;
  };
  /** Has the device keep the files of the page itself (no board, no answer of the service), so that it opens without its server. `script`: what does it, from the page's own address. */
  shell?(script: string): Promise<Here>;
}
export const PORT_PARTS = ["photo", "voice", "notice", "shape", "wake", "copy", "online", "files", "taps"] as const;
