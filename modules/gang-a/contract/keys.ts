/**
 * Keys. The engine never re-keys an object (facts-store-trial, section 6), so their forms are settled here.
 * A pupil's key means nothing; the old word stays in `student.slug` and is found by `sql_student_by_alias`.
 */
import { z } from "zod";

/** Letters without the ones that are misread; ten of them are 48 bits. */
const LETTERS = "abcdefghjkmnpqrstuvwxyz23456789";
export const PUPIL_KEY = /^p-[a-hjkmnp-z2-9]{10}$/;

export function newKey(prefix: string, random: (n: number) => Uint8Array = (n) => crypto.getRandomValues(new Uint8Array(n))): string {
  let out = "";
  // 256 is no multiple of 31; bytes above the last whole round would favour the first letters.
  while (out.length < 10) for (const b of random(16)) if (b < 248 && out.length < 10) out += LETTERS[b % 31];
  return `${prefix}-${out}`;
}
export const newPupilKey = (): string => newKey("p");
/**
 * The key of a pupil he takes in: the same tap gives the same pupil. Pure, for the page may ask for it too; a tap is random, so
 * four mixed sums of it are as good as chance here, where nobody tries to break it.
 */
export function pupilKeyOf(tap: string): string {
  let round = 0;
  const mixed = (salt: string): number => {
    let h = 2166136261;
    for (const ch of `${salt}:${tap}`) h = Math.imul(h ^ ch.codePointAt(0)!, 16777619);
    h = Math.imul(h ^ (h >>> 15), 2246822507); h = Math.imul(h ^ (h >>> 13), 3266489909);
    return (h ^ (h >>> 16)) >>> 0;
  };
  return newKey("p", (n) => { const r = round++; return Uint8Array.from({ length: n }, (_, i) => (mixed(`${r}.${i >> 2}`) >>> ((i & 3) * 8)) & 255); });
}

/** A tap id, made on the device at the press. Also the request id of the store, whose form it obeys. */
export const tapId = z.string().regex(/^(?!copy-)[A-Za-z0-9][A-Za-z0-9._-]{7,59}$/, "8 to 60 letters, digits, . _ -, and not copy- in front");

/** Made from the tap alone, so the same press gives the same keys however often it arrives. */
export const decisionKey = (tap: string): string => `d-${tap}`;
/**
 * A decision that the copy made out of an old record is no press of his (R68). Its key says so, and nothing else is asked: every reference
 * to a decision carries the key, so no function needs a look-up. The copy makes its taps here; no tap of a page begins so (`tapId`), and
 * the store takes such a key only with `copied_day`, and `copied_day` only with such a key: a writer that forgets one of the two is refused.
 */
export const copyTap = (made: string): string => `copy-${made}`;
export const COPIED_DECISION = decisionKey(copyTap(""));
export const isCopied = (decision: string): boolean => decision.startsWith(COPIED_DECISION);
/** A decision read back from a saved record by `from-record` (`d-fr-…`): never a press of his. */
export const FROM_RECORD_DECISION = decisionKey("fr-");
export const isFromRecord = (decision: string): boolean => decision.startsWith(FROM_RECORD_DECISION);
export const effectKey = (tap: string): string => `e-${tap}`;
export const textKey = (tap: string): string => `x-${tap}`;
export const paperKey = (tap: string): string => `c-${tap}`;
export const homeworkKey = (tap: string): string => `h-${tap}`;
/** A homework read back from a saved record by `from-record` (`h-fr-…`): never a press of his. */
export const FROM_RECORD_HOMEWORK = homeworkKey("fr-");
export const isFromRecordHomework = (homework: string): boolean => homework.startsWith(FROM_RECORD_HOMEWORK);

/** `n` counts within one press, from 1. */
export const markKey = (tap: string, n: number): string => `m-${tap}.${n}`;
export const checkKey = (tap: string): string => `q-${tap}`;
export const stepKey = (tap: string): string => `s-${tap}`;
export const stuckKey = (tap: string): string => `k-${tap}`;
export const noteKey = (tap: string): string => `n-${tap}`;
/** One of `remind`, or the n-th line of a talk. */
export const reminderKey = (tap: string, n?: number): string => (n === undefined ? `n-${tap}` : `n-${tap}.${n}`);
export const exceptionKey = (tap: string): string => `v-${tap}`;
/** What no other source has a key for: a book he named himself, a test he marked on paper. */
export const ownKey = (tap: string, n?: number): string => (n === undefined ? `own:${tap}` : `own:${tap}.${n}`);

export const recordKey = (pupil: string, day: string): string => `${pupil}|${day}`;
export const sectionStateKey = (pupil: string, section: string): string => `${pupil}|${section}`;
export const studentBookKey = (pupil: string, bookCode: string): string => `${pupil}|${bookCode}`;
export const enrollmentKey = (pupil: string, teacher: string, from: string): string => `${pupil}|${teacher}|${from}`;
export const leftKey = (what: string, object: string): string => `${what}|${object}`;
export const answerKey = (sitting: string, number: number): string => `${sitting}|${number}`;

/**
 * The key of an object of version 6 under the new pupil key: `<slug>` and `<slug>|<rest>` change, all else
 * stays. Used once, by the copy into the new store (lane B2).
 */
export function rekey(old: string, pupils: Readonly<Record<string, string>>): string {
  const [head, ...rest] = old.split("|");
  const next = head !== undefined && Object.hasOwn(pupils, head) ? pupils[head] : undefined;
  return next === undefined ? old : [next, ...rest].join("|");
}

/** The namespace of the store, as version 6 has it. */
export const NAMESPACE = { instance: "vps://palantirkc", account: "root" } as const;
export interface StoreRef { object_type: string; namespace: typeof NAMESPACE; native_key: string }
export const storeRef = (object_type: string, native_key: string): StoreRef => ({ object_type, namespace: NAMESPACE, native_key });
