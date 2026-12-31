/**
 * Presses on their way, of two kinds. What may wait (`OFFLINE`) is kept on the device first, then sent, and goes again
 * until it has an answer, in the order in which he pressed, because a later one may rest on an earlier one. What leaves
 * the house, or speaks of an effect, holds for this moment only: it is sent once and never kept, and when nobody
 * answers he hears that, for a [Save] that goes out an hour later is a save he did not press.
 */
import { canonical } from "../contract/canonical.ts";
import type { DevicePort } from "../contract/device/port.ts";
import type { PressAnswer } from "../contract/messages/api.ts";
import { OFFLINE, type Press } from "../contract/messages/press.ts";
import { afterOwn } from "../contract/messages/saw.ts";
import type { Transport } from "./transport/port.ts";

const FIRST_WAIT = 1000, LONGEST_WAIT = 20_000;
/** So long the service may look whether a save stands in the store; after that he is told that nobody knows. */
const ASK_MS = 60_000;
/** So long a judgement press waits on the device so he can take it back before it goes out (R92 of jobs.md). */
export const MOMENT_MS = 6_000;
/** Key in `device.files` holding only the tool name of a required correction slip abandoned by reload. */
const NO_REASON_FILE = "no_reason_tool";
/** Key in `device.files` of what he pressed to go out and has no answer yet. It is only told to the next page, never sent by it. */
const UNFINISHED_FILE = "unfinished_presses";
/** Add-only presses naming no object: repeated with the same content while the first waits, they go out once (R92). */
const ADD_ONLY: ReadonlySet<string> = new Set(["set_homework", "note_stuck", "remind", "begin_book", "begin_exam"]);
const isAddOnly = (p: Press): boolean => {
  if (ADD_ONLY.has(p.do)) return true;
  if (p.do === "choose_clinic") return p.decided.supersedes === undefined;
  if (p.do === "take_in") return p.student === undefined;
  if (p.do === "set_exception") return p.replaces === undefined;
  return false;
};
const contentOf = (p: Press): string => {
  const { tap: _t, at: _a, device: _d, ...rest } = p as unknown as Record<string, unknown>;
  return canonical(rest);
};
/**
 * So many go at once. The store takes a second for a section with a dozen answers; more in one call would outlast the time after which
 * the page calls the line broken, and he sees the count go down.
 */
export const AT_ONCE = 8;
const refused = (tap: string, code: string): PressAnswer => ({ is: "refused", tap, code });

export interface OutboxHears {
  /** Gives back the press that goes in place of this one, at once and before all others, or nothing. */
  answer: (p: Press, a: PressAnswer) => Press | void; change: () => void;
  /** What comes behind this one waits for its answer, instead of going in the same call. */
  alone?: (p: Press) => boolean;
  /** The service cannot say yet whether it is saved: it asks the store. */
  asking?: (p: Press) => void;
  /** Somebody is on the line again. */
  back?: () => void;
  /** A previous page died while a required correction slip was open; only the tool name was kept. */
  noReason?: (tool: string) => void;
  /** A previous page went before these were through, as it wrote them down with `unfinished`. */
  unfinished?: (kept: string) => void;
  /** Another tab cancelled or already finished a press that this tab had loaded from disk. */
  dropped?: (p: Press) => void;
  /** True while the store is restored or has an unseen restore: non-offline presses must not retry into it. */
  restored?: () => boolean;
  /** Incremented whenever a restore is observed, so an in-flight `#once` never resends after a restore. */
  restoreGen?: () => number;
}

export class Outbox {
  /** What may wait, oldest first. */
  readonly waiting: Press[] = [];
  /** What must not wait and has no answer yet. */
  readonly now: Press[] = [];
  /** False: this device keeps nothing, so a closed page loses what is not sent. */
  keeps = true;
  /** Whether the last call found someone on the line. */
  line = true;
  /** How often the line was found broken. */
  losses = 0;
  #keeping: Promise<unknown> = Promise.resolve();
  /** Strict FIFO queue for all device disk writes/drops so a slow keep can never overtake a cancel/drop. */
  #disk: Promise<unknown> = Promise.resolve();
  #pendingWrites = 0;
  /** Bytes that go before their press, by digest, while this page is open; the device holds them beyond that where it can. */
  readonly #bytes = new Map<string, Blob>();
  /** By tap, the digest of its photo: what may be dropped once the tap is. */
  readonly #photos = new Map<string, string>();
  /** Taps whose bytes or tap record are not yet kept on disk, or that wait for a required reason: they are not called kept. */
  readonly #unkept = new Set<string>();
  /** Taps whose first writing on the device is still under way: that they do not lie there yet says nothing about another tab. */
  readonly #writing = new Set<string>();
  /** Taps waiting for a required reason that must not be persisted until `release`. */
  readonly #deferred = new Set<string>();
  /** The tap whose required reason slip owns `NO_REASON_FILE` on the device. */
  #noReasonTap = "";
  /** Taps marked to wait in their 6-second take-back moment when `add` is called. */
  readonly #momentDeferred = new Set<string>();
  /** Taps whose 6-second moment starts only after `release` (corrections counted from the given reason). */
  readonly #momentAfterRelease = new Set<string>();
  /** Epoch ms until which a moment-held press may not be sent by any tab. */
  readonly #holdUntil = new Map<string, number>();
  /** Taps loaded from disk (possibly shared with another tab). */
  readonly #fromDisk = new Set<string>();
  /** Taps that entered a take-back moment (so `#send` verifies disk before sending). */
  readonly #hadMoment = new Set<string>();
  /** Taps flushed while leaving the page that should go out with `keepalive: true`. */
  readonly #keepalive = new Set<string>();
  /** Presses held for their 6-second take-back moment; each lets every other press go on. */
  readonly #moments = new Map<string, ReturnType<typeof setTimeout>>();
  /** Resolvers waking any `#once` sleep when closed or restored. */
  readonly #onceWake = new Set<() => void>();
  #sending: Promise<void> | null = null;
  /** Went over the line once, or may have: the service may know it, and the same tap with another `saw` would be another press to it. */
  readonly #sent = new Set<string>();
  /** The one press that waits for a word of his, such as why he corrects. It lies on the device and is counted; those behind it wait with it. */
  #held = "";
  #wait = FIRST_WAIT;
  #timer: ReturnType<typeof setTimeout> | undefined;

  constructor(readonly device: DevicePort, readonly transport: Pick<Transport, "press" | "outbox" | "here"> & Partial<Pick<Transport, "putPhoto">>, readonly on: OutboxHears, readonly askMs = ASK_MS, readonly clock: () => number = () => Date.now()) {
    device.onOnline(() => this.wake());
  }
  get count(): number { return this.waiting.length + this.now.length; }
  /** How many are really kept on this device: only of these he may be told so. */
  get held(): number { return this.keeps ? this.waiting.filter((p) => !this.#unkept.has(p.tap)).length : 0; }
  /** Is this one kept on the device, so that a closed page does not lose it? */
  holds(tap: string): boolean { return this.keeps && !this.#unkept.has(tap); }
  /** True while anything is under way on disk, on the wire, in a take-back moment, held for a reason, or not yet kept on disk. */
  get busy(): boolean {
    return this.#pendingWrites > 0
      || this.#sending !== null
      || this.now.length > 0
      || this.#moments.size > 0
      || this.#momentAfterRelease.size > 0
      || this.#momentDeferred.size > 0
      || this.#held !== ""
      || this.held < this.waiting.length;
  }
  /** Wakes any sleeping `#once` poll when a restore is observed so it stops without resending. */
  notifyRestored(): void { for (const w of [...this.#onceWake]) w(); }

  #onDisk(work: () => Promise<boolean | void>): Promise<void> {
    const startNow = this.#pendingWrites === 0;
    this.#pendingWrites++;
    const run = (): Promise<boolean | void> => {
      try { return work(); } catch (e) { return Promise.reject(e); }
    };
    const next = (startNow ? run() : this.#disk.then(run, run)).then((notified) => {
      this.#pendingWrites--;
      if (this.#pendingWrites === 0 && !notified) this.on.change();
    }, () => {
      this.#pendingWrites--;
      if (this.#pendingWrites === 0) this.on.change();
    });
    this.#disk = next;
    return next;
  }

  /** What an earlier page left behind. Gives them back so that the board can show them. */
  async start(): Promise<Press[]> {
    const dropped = await this.device.files.get(NO_REASON_FILE).catch(() => ({ here: false as const, why: "failed" as const }));
    if (dropped.here) {
      const tool = (await dropped.file.text().catch(() => "")).trim();
      await this.device.files.drop(NO_REASON_FILE).catch(() => {});
      this.on.noReason?.(tool);
    }
    const cut = await this.device.files.get(UNFINISHED_FILE).catch(() => ({ here: false as const, why: "failed" as const }));
    if (cut.here) {
      const kept = await cut.file.text().catch(() => "");
      await this.device.files.drop(UNFINISHED_FILE).catch(() => {});
      if (kept) this.on.unfinished?.(kept);
    }
    const left = await this.device.taps.all();
    this.keeps = left.here;
    const old = left.here ? left.taps.filter((t) => !this.waiting.some((w) => w.tap === t.tap)) : [];
    this.waiting.unshift(...old);
    const now = this.clock();
    for (const t of old) {
      this.#fromDisk.add(t.tap);
      if (t.do === "keep_photo") this.#photos.set(t.tap, t.digest);
      const until = left.here ? left.holdUntil?.[t.tap] : undefined;
      if (until !== undefined && until > now) {
        this.#holdUntil.set(t.tap, until);
        this.#hadMoment.add(t.tap);
        this.#moments.set(t.tap, setTimeout(() => this.releaseMoment(t.tap), until - now));
      }
      // The page before this one may have let it go while it closed, also within its six seconds: from here on it is taken back by a press of its own.
      this.#sent.add(t.tap);
    }
    this.on.change();
    this.wake();
    return old;
  }
  /** Writes down what is not through yet, so that a page that goes now is spoken of by the next one; "": all of it is through. */
  unfinished(kept: string): void {
    if (this.#closed) return;
    void this.#onDisk(async () => {
      await (kept ? this.device.files.keep(UNFINISHED_FILE, new Blob([kept], { type: "text/plain" })) : this.device.files.drop(UNFINISHED_FILE)).catch(() => {});
      return false;
    });
  }
  /** Existing waiting press with identical content for an add-only press that names no object. */
  duplicateOf(p: Press): Press | undefined {
    if (!isAddOnly(p)) return undefined;
    const body = contentOf(p);
    return this.waiting.find((w) => w.do === p.do && contentOf(w) === body);
  }
  /** True when `tap` is waiting and has never been handed to transport (safe to replace or take back). */
  canCancel(tap: string): boolean { return !this.#sent.has(tap) && this.waiting.some((x) => x.tap === tap); }
  /** True while `tap` sits in its 6-second take-back moment. */
  inMoment(tap: string): boolean { return this.#moments.has(tap); }
  /** Sends one moment-held press now (another tool reads the same object, or its 6s timer ended). */
  releaseMoment(tap: string): void {
    const t = this.#moments.get(tap);
    if (t === undefined) return;
    clearTimeout(t);
    this.#moments.delete(tap);
    this.#holdUntil.delete(tap);
    this.on.change();
    this.#pump();
    // If offline or still waiting unsent, clear its holdUntil on disk without resurrecting a tap cancelled in another tab.
    if (this.keeps && !this.#fromDisk.has(tap) && !this.#sent.has(tap)) {
      void this.#onDisk(async () => {
        const live = this.waiting.find((x) => x.tap === tap);
        if (!live || this.#unkept.has(tap) || this.#sent.has(tap)) return false;
        const disk = await this.device.taps.all();
        if (disk.here && disk.taps.some((x) => x.tap === tap)) await this.device.taps.keep(live).catch(() => {});
        return false;
      });
    }
  }
  /** Sends every moment-held press now (approving something or leaving the page). */
  releaseAllMoments(keepalive = false): void {
    if (this.#moments.size === 0) return;
    const toClear: string[] = [];
    for (const [tap, t] of this.#moments) {
      clearTimeout(t);
      this.#holdUntil.delete(tap);
      if (keepalive) {
        this.#keepalive.add(tap);
      } else if (this.keeps && !this.#fromDisk.has(tap)) {
        toClear.push(tap);
      }
    }
    this.#moments.clear();
    this.on.change();
    this.#pump();
    if (toClear.length > 0) {
      void this.#onDisk(async () => {
        const unsent = toClear.filter((tap) => !this.#sent.has(tap) && !this.#unkept.has(tap) && this.waiting.some((x) => x.tap === tap));
        if (unsent.length === 0) return false;
        const disk = await this.device.taps.all();
        if (!disk.here) return false;
        const onDisk = new Set(disk.taps.map((x) => x.tap));
        for (const tap of unsent) {
          const live = this.waiting.find((x) => x.tap === tap);
          if (live && onDisk.has(tap)) await this.device.taps.keep(live).catch(() => {});
        }
        return false;
      });
    }
  }
  /** The bytes that a `keep_photo` names, given before the press is added: they are kept with it and sent before it. */
  carry(p: Press, file: Blob): void {
    if (p.do !== "keep_photo") return;
    this.#bytes.set(p.digest, file);
    this.#photos.set(p.tap, p.digest);
    // Until they are on the device, the press is not called kept.
    this.#unkept.add(p.tap);
  }
  /** Marks `tap` as waiting for a required reason so `add` does not persist the press before `release` (only the tool name is kept for reload notice). */
  keepLater(tap: string, tool = ""): void {
    this.#deferred.add(tap);
    this.#noReasonTap = tap;
    void this.#onDisk(async () => {
      if (this.#noReasonTap !== tap) return false;
      await this.device.files.keep(NO_REASON_FILE, new Blob([tool], { type: "text/plain" })).catch(() => {});
      return false;
    });
  }
  /** Marks `tap` to wait in its 6-second take-back moment once `add` persists it. */
  holdMoment(tap: string): void { this.#momentDeferred.add(tap); }
  add(p: Press, hold = false, keep = true): void {
    const moment = this.#momentDeferred.delete(p.tap);
    if (hold) this.#held = p.tap;
    if (!OFFLINE.has(p.do)) { this.#deferred.delete(p.tap); this.now.push(p); void this.#once(p); return; }
    if (this.duplicateOf(p)) { this.on.change(); return; }
    this.waiting.push(p);
    // A press waiting for a required reason is neither sent nor kept on the device until the reason is given.
    if (!keep || this.#deferred.delete(p.tap)) {
      if (moment && hold) this.#momentAfterRelease.add(p.tap);
      this.#unkept.add(p.tap);
      this.on.change();
      return;
    }
    if (moment) {
      if (hold) this.#momentAfterRelease.add(p.tap);
      else if (this.keeps) {
        this.#holdUntil.set(p.tap, this.clock() + MOMENT_MS);
        this.#hadMoment.add(p.tap);
        this.#moments.set(p.tap, setTimeout(() => this.releaseMoment(p.tap), MOMENT_MS));
      }
    }
    const write = async (): Promise<boolean> => {
      const live = this.waiting.find((x) => x.tap === p.tap);
      if (!live) return false;
      try {
        const k = await this.device.taps.keep(live, this.#holdUntil.get(live.tap));
        if (k.here) {
          const late = this.#unkept.delete(live.tap);
          const changed = late || !this.keeps;
          this.keeps = true;
          if (changed) this.on.change();
          return changed;
        }
        this.#unkept.add(live.tap);
        this.keeps = false;
        this.releaseMoment(live.tap);
        this.on.change();
        return true;
      } catch {
        this.#unkept.add(live.tap);
        this.keeps = false;
        this.releaseMoment(live.tap);
        this.on.change();
        return true;
      }
    };
    const file = p.do === "keep_photo" ? this.#bytes.get(p.digest) : undefined;
    // A press whose bytes this device cannot keep is not kept either, and is not called so.
    this.#writing.add(p.tap);
    const kept = this.#onDisk(async () => {
      if (!this.waiting.some((x) => x.tap === p.tap)) return false;
      if (file && p.do === "keep_photo") {
        try {
          const f = await this.device.files.keep(p.digest, file);
          if (!f.here) { this.releaseMoment(p.tap); this.on.change(); return true; }
        } catch {
          this.releaseMoment(p.tap); this.on.change(); return true;
        }
      }
      return write();
    });
    void kept.then(() => this.#writing.delete(p.tap));
    // Kept before it is sent: a page that dies in between has lost nothing. A store that hangs must not stop the line.
    this.#keeping = Promise.race([kept, new Promise((r) => setTimeout(r, 300))]);
    void this.#keeping.then(() => this.#pump());
  }
  /** It goes as it is now. A page that dies before this has kept it as it was: it goes out when the page is opened again. */
  release(tap: string, change: (p: Press) => Press = (p) => p): void {
    if (this.#held !== tap) return;
    this.#held = "";
    if (this.#noReasonTap === tap) {
      this.#noReasonTap = "";
      void this.#onDisk(async () => { await this.device.files.drop(NO_REASON_FILE).catch(() => {}); return false; });
    }
    const wasUnkept = this.#unkept.has(tap);
    // Changed as it lies here now: an answer to an earlier one may have given it another `saw` meanwhile.
    const i = this.waiting.findIndex((x) => x.tap === tap), was = this.waiting[i], p = was && change(was);
    const startMoment = this.#momentAfterRelease.delete(tap);
    if (startMoment && p && this.keeps) {
      this.#holdUntil.set(tap, this.clock() + MOMENT_MS);
      this.#hadMoment.add(tap);
      this.#moments.set(tap, setTimeout(() => this.releaseMoment(tap), MOMENT_MS));
    }
    if (p && (wasUnkept || was !== p || startMoment)) {
      this.waiting[i] = p;
      const write = async (): Promise<boolean> => {
        const live = this.waiting.find((x) => x.tap === p.tap);
        if (!live) return false;
        try {
          // Single transaction upsert (never drop then keep).
          const k = await this.device.taps.keep(live, this.#holdUntil.get(live.tap));
          if (k.here) {
            const late = this.#unkept.delete(live.tap);
            const changed = late || !this.keeps;
            this.keeps = true;
            if (changed) this.on.change();
            return changed;
          }
          this.keeps = false;
          this.releaseMoment(live.tap);
          this.on.change();
          return true;
        } catch {
          this.keeps = false;
          this.releaseMoment(live.tap);
          this.on.change();
          return true;
        }
      };
      const file = p.do === "keep_photo" ? this.#bytes.get(p.digest) : undefined;
      const kept = this.#onDisk(async () => {
        if (!this.waiting.some((x) => x.tap === p.tap)) return false;
        if (file && p.do === "keep_photo") {
          try {
            const f = await this.device.files.keep(p.digest, file);
            if (!f.here) { this.releaseMoment(p.tap); this.on.change(); return true; }
          } catch {
            this.releaseMoment(p.tap); this.on.change(); return true;
          }
        }
        return write();
      });
      this.#keeping = Promise.race([kept, new Promise((r) => setTimeout(r, 300))]);
    }
    void this.#keeping.then(() => this.#pump());
  }
  /** He has settled or dismissed what the service said no to; until then the tap stays on the device. */
  dismiss(tap: string): void {
    this.#keepalive.delete(tap);
    this.#momentAfterRelease.delete(tap);
    this.#holdUntil.delete(tap);
    this.#fromDisk.delete(tap);
    this.#hadMoment.delete(tap);
    const digest = this.#photos.get(tap);
    this.#photos.delete(tap);
    this.#unkept.delete(tap);
    const dropFile = digest !== undefined && ![...this.#photos.values()].includes(digest);
    if (dropFile) this.#bytes.delete(digest);
    // Serialized behind any in-flight keep so a slow keep cannot overtake this drop.
    void this.#onDisk(async () => {
      await this.device.taps.drop(tap).catch(() => {});
      if (dropFile && digest !== undefined) await this.device.files.drop(digest).catch(() => {});
      return false;
    });
  }
  /** Takes back a press that has not left this device yet (e.g. a correction slip he cancelled, replacement, or take-back moment). */
  cancel(tap: string): boolean {
    const i = this.waiting.findIndex((x) => x.tap === tap);
    if (i < 0 || this.#sent.has(tap)) return false;
    const [was] = this.waiting.splice(i, 1);
    // Taken back before its bytes went up: they leave this device too, unless another press still names them.
    if (was?.do === "keep_photo" && !this.waiting.some((x) => x.do === "keep_photo" && x.digest === was.digest)) this.#photos.set(tap, was.digest);
    if (this.#held === tap) this.#held = "";
    this.#deferred.delete(tap);
    this.#momentDeferred.delete(tap);
    this.#momentAfterRelease.delete(tap);
    this.#keepalive.delete(tap);
    if (this.#noReasonTap === tap) {
      this.#noReasonTap = "";
      void this.#onDisk(async () => { await this.device.files.drop(NO_REASON_FILE).catch(() => {}); return false; });
    }
    const mt = this.#moments.get(tap);
    if (mt !== undefined) { clearTimeout(mt); this.#moments.delete(tap); }
    this.dismiss(tap);
    void this.#keeping.then(() => this.#pump());
    return true;
  }
  /** The photos of these presses go first: a press whose bytes are not there is refused (`file_missing`). A broken line throws, and all of it waits. */
  async #upload(batch: readonly Press[]): Promise<void> {
    for (const p of batch) {
      if (p.do !== "keep_photo") continue;
      this.#photos.set(p.tap, p.digest);
      const held = this.#bytes.get(p.digest) ?? await this.device.files.get(p.digest).then((f) => (f.here ? f.file : undefined));
      if (held) await this.transport.putPhoto?.(p.digest, held);
    }
  }
  /** Someone may be on the line again: try at once. */
  wake(): void { this.#wait = FIRST_WAIT; clearTimeout(this.#timer); this.#timer = undefined; this.#pump(); }
  /** The line is found to be broken by somebody else, the stream of events for one. */
  lost(): void { this.losses++; this.line = false; this.#later(this.#wait); this.on.change(); }
  close(): void {
    this.#closed = true;
    clearTimeout(this.#timer);
    // When this tab closes cleanly, clear its own take-back deadlines on disk so reopening sends them once (R92).
    const ownMoments = [...this.#moments.keys()].filter((tap) => !this.#fromDisk.has(tap));
    for (const t of this.#moments.values()) clearTimeout(t);
    this.#moments.clear();
    this.#momentAfterRelease.clear();
    this.#holdUntil.clear();
    if (this.keeps && ownMoments.length > 0) {
      const snap = ownMoments.flatMap((tap) => {
        const w = this.waiting.find((x) => x.tap === tap);
        return w && !this.#unkept.has(tap) ? [w] : [];
      });
      if (snap.length > 0) {
        void this.#onDisk(async () => {
          const disk = await this.device.taps.all();
          if (!disk.here) return false;
          const onDisk = new Set(disk.taps.map((x) => x.tap));
          for (const w of snap) if (onDisk.has(w.tap)) await this.device.taps.keep(w).catch(() => {});
          return false;
        });
      }
    }
    this.#fromDisk.clear();
    this.#hadMoment.clear();
    this.#keepalive.clear();
    for (const w of [...this.#onceWake]) w();
    this.#onceWake.clear();
  }
  #closed = false;

  #later(ms: number): void { if (!this.#closed) this.#timer ??= setTimeout(() => { this.#timer = undefined; this.#pump(); }, ms); }
  #found(): void { const was = this.line; this.line = true; this.#wait = FIRST_WAIT; if (!was) this.on.back?.(); }

  /**
   * One is kept. Those behind it that never went out were made after it and name what stood there before it: they saw what it left, or
   * his own words would ask him (contract R23). Within one call the service sees to the same.
   */
  #left(own: Press, revisions: Readonly<Record<string, string>>): void {
    for (const l of [this.waiting, this.now]) for (const [i, p] of l.entries()) {
      const next = this.#sent.has(p.tap) ? p : afterOwn(p, own, revisions);
      if (next === p) continue;
      l[i] = next;
      if (l === this.waiting && !this.#unkept.has(next.tap)) {
        void this.#onDisk(async () => {
          const live = this.waiting.find((x) => x.tap === next.tap);
          if (live) await this.device.taps.keep(live, this.#holdUntil.get(live.tap)).catch(() => {});
          return false;
        });
      }
    }
  }

  #nextBatch(): Press[] {
    const until = this.waiting.findIndex((p) => p.tap === this.#held);
    const slice = until < 0 ? this.waiting : this.waiting.slice(0, until);
    const batch: Press[] = [];
    const blocked = new Set<string>();
    const sentBlocked = new Set<string>();
    for (const p of slice) {
      const keys = Object.keys(p.saw);
      if (this.#moments.has(p.tap) || keys.some((k) => blocked.has(k)) || (!this.#sent.has(p.tap) && keys.some((k) => sentBlocked.has(k)))) {
        for (const k of keys) blocked.add(k);
        continue;
      }
      batch.push(p);
      if (this.on.alone?.(p) || batch.length >= AT_ONCE) break;
      // A press that was perhaps sent blocks new unsent presses sharing its objects until its answer arrives.
      // Reloaded presses already in `#sent` stay batched together so the service chains them with `afterKept`.
      if (this.#sent.has(p.tap)) {
        for (const k of keys) sentBlocked.add(k);
      }
    }
    return batch;
  }

  #pump(): void {
    const hasReady = this.#nextBatch().length > 0;
    if (this.#closed || this.#sending || this.#timer !== undefined || (!hasReady && this.line)) return;
    this.#sending = this.#send().then((again) => {
      this.#sending = null;
      this.on.change();
      if (again) this.#later(again); else this.#pump();
    });
  }
  /** Gives back how long to wait before the next try; 0: go on. */
  async #send(): Promise<number> {
    let again = 0;
    try {
      const batch = this.#nextBatch();
      // Nothing to send and no line: only looking whether somebody is there, or the next [Save] would be refused for ever.
      if (batch.length === 0) { if (this.line) return 0; await this.transport.here(); this.#found(); return 0; }
      if (batch.some((p) => p.do === "keep_photo")) await this.#upload(batch);
      // After uploading, send only what still stands in `waiting` (cancelled or replaced presses are dropped).
      let live = batch.flatMap((p) => { const w = this.waiting.find((x) => x.tap === p.tap); return w ? [w] : []; });
      if (live.length === 0) return 0;
      const keepalive = live.some((p) => this.#keepalive.has(p.tap));
      // For taps shared across tabs or that had a take-back moment, verify disk before sending:
      // another tab may have cancelled it, or its moment deadline on disk may still lie in the future.
      if (!keepalive && this.keeps && live.some((p) => this.#fromDisk.has(p.tap) || this.#hadMoment.has(p.tap))) {
        if (this.#pendingWrites > 0) await Promise.race([this.#disk, new Promise((r) => setTimeout(r, 300))]);
        const disk = await this.device.taps.all();
        if (disk.here) {
          const onDisk = new Set(disk.taps.map((x) => x.tap));
          const now = this.clock();
          const ready: Press[] = [];
          for (const p of live) {
            if (!onDisk.has(p.tap) && !this.#unkept.has(p.tap) && !this.#writing.has(p.tap)) {
              const idx = this.waiting.findIndex((x) => x.tap === p.tap);
              if (idx >= 0) this.waiting.splice(idx, 1);
              this.#fromDisk.delete(p.tap);
              this.#hadMoment.delete(p.tap);
              this.#holdUntil.delete(p.tap);
              this.on.dropped?.(p);
              continue;
            }
            const until = this.#fromDisk.has(p.tap) ? disk.holdUntil?.[p.tap] : undefined;
            if (until !== undefined && until > now) {
              this.#holdUntil.set(p.tap, until);
              if (!this.#moments.has(p.tap)) this.#moments.set(p.tap, setTimeout(() => this.releaseMoment(p.tap), until - now));
              continue;
            }
            ready.push(p);
          }
          live = ready;
          if (live.length === 0) return 0;
        }
      }
      // What he took back while the device was read is not sent, or it would stand in the store against his word.
      live = live.flatMap((p) => { const w = this.waiting.find((x) => x.tap === p.tap); return w ? [w] : []; });
      if (live.length === 0) return 0;
      for (const p of live) { this.#sent.add(p.tap); this.#keepalive.delete(p.tap); }
      const answers = live.length === 1
        ? [await (keepalive ? this.transport.press(live[0]!, { keepalive: true }) : this.transport.press(live[0]!))]
        : await (keepalive ? this.transport.outbox(live, { keepalive: true }) : this.transport.outbox(live));
      this.#found();
      if (answers.length === 0) again = FIRST_WAIT;
      /** Those of this call that are kept, each as it rested on the ones before it. */
      const kept: [Press, Readonly<Record<string, string>>][] = [];
      for (const a of answers) {
        // One that is not kept says nothing about those behind it.
        if (a.is === "not_kept") { again = Math.max(again, 1000, a.retry_after_s * 1000); continue; }
        const i = this.waiting.findIndex((p) => p.tap === a.tap);
        if (i < 0) continue;
        const [p] = this.waiting.splice(i, 1);
        if (a.is === "kept") { const own = kept.reduce((x, [earlier, left]) => afterOwn(x, earlier, left), p!); kept.push([own, a.revisions]); this.#left(own, a.revisions); }
        // Put aside, the service holds it whole and shows it on every page.
        if (a.is === "kept" || a.is === "aside") this.dismiss(a.tap);
        const instead = this.on.answer(p!, a);
        if (instead) {
          this.waiting.unshift(instead);
          this.#unkept.add(instead.tap);
          void this.#onDisk(async () => {
            if (!this.waiting.some((x) => x.tap === instead.tap)) return false;
            const k = await this.device.taps.keep(instead).catch(() => ({ here: false as const }));
            if (k.here) this.#unkept.delete(instead.tap);
            return false;
          });
        }
      }
    } catch {
      this.losses++; this.line = false; again = this.#wait; this.#wait = Math.min(LONGEST_WAIT, this.#wait * 2);
    }
    return again;
  }

  async #once(p: Press): Promise<void> {
    this.on.change();
    const gen = this.on.restoreGen?.() ?? 0;
    // What he pressed before goes first: this may rest on it.
    await this.#keeping;
    while (this.#sending) await this.#sending;
    if (this.#closed) { const i = this.now.indexOf(p); if (i >= 0) this.now.splice(i, 1); return; }
    p = this.now.find((x) => x.tap === p.tap) ?? p;
    if (this.on.restored?.() || (this.on.restoreGen?.() ?? 0) !== gen) {
      const i = this.now.indexOf(p); if (i >= 0) this.now.splice(i, 1);
      void this.on.answer(p, refused(p.tap, "store_restored"));
      this.on.change();
      return;
    }
    this.#sent.add(p.tap);
    const until = this.clock() + this.askMs;
    let a: PressAnswer | null = null;
    while (!a) {
      if (this.#closed) break;
      if (!this.line || !this.device.online()) { a = refused(p.tap, "no_line"); this.wake(); break; }
      if (this.on.restored?.() || (this.on.restoreGen?.() ?? 0) !== gen) { a = refused(p.tap, "answer_lost"); break; }
      try { a = await this.transport.press(p); } catch { a = refused(p.tap, "answer_lost"); this.line = false; this.#later(this.#wait); break; }
      if (a.is !== "not_kept") break;
      if (this.on.restored?.() || (this.on.restoreGen?.() ?? 0) !== gen) { a = refused(p.tap, "answer_lost"); break; }
      // It lies with the service, which never sends it again by itself but asks the store. The same tap asks for the end of it.
      if (this.clock() >= until) { a = refused(p.tap, "answer_lost"); break; }
      this.on.asking?.(p);
      const waitMs = Math.min(Math.max(1, a.retry_after_s) * 1000, Math.max(0, until - this.clock()));
      await new Promise<void>((resolve) => {
        const wake = (): void => { clearTimeout(t); this.#onceWake.delete(wake); resolve(); };
        const t = setTimeout(wake, waitMs);
        this.#onceWake.add(wake);
      });
      if (this.#closed) break;
      // The line went or the store was restored while it waited: never resend into a restored store.
      a = !this.line || this.on.restored?.() || (this.on.restoreGen?.() ?? 0) !== gen ? refused(p.tap, "answer_lost") : null;
    }
    const idx = this.now.indexOf(p);
    if (idx >= 0) this.now.splice(idx, 1);
    if (!a) return;
    if (a.is === "kept") this.#left(p, a.revisions);
    void this.on.answer(p, a);
    this.on.change();
  }
}
