/**
 * A model that words a text. There is none now: no key, no address, no call. Whoever adds one puts it behind this
 * form; the answer is a proposal he reads, never a text that is saved by itself.
 */
export interface WordingAsk { job: string; language: "en" | "ko"; facts: readonly string[] }
export type Worded = { here: true; text: string; version: string } | { here: false };
export interface Wording { readonly here: boolean; word(ask: WordingAsk): Promise<Worded> }
export const noWording: Wording = { here: false, word: () => Promise.resolve({ here: false }) };
