/** What the machine must know of each kind. A kind without a line here cannot be queued: the type asks for all. */
import type { EffectKind } from "../vocabulary.ts";
import type { EffectRule } from "./states.ts";

const plain: EffectRule = { cancelSeconds: 0, waitsForRow: false, sheets: false, ledger: false };
/**
 * Only the ledger of sends in edu-ops can say "not there" of these (R14). A row, page or list that does not show such a send says
 * nothing: the button given back on it would send a second one.
 */
const sent: EffectRule = { ...plain, ledger: true };
export const EFFECT_RULES: Readonly<Record<EffectKind, EffectRule>> = {
  daily_record: { ...plain, waitsForRow: true },
  clinic: plain,
  print: { ...plain, sheets: true },
  // The report is laid down for the parent to read later; nobody is told by it. Only the message tells.
  study_report: sent,
  alimtalk: { ...sent, cancelSeconds: 60 },
  exam_paper: sent, exam_assign: sent, cism: plain, drive: plain,
};
export const LEDGER_OF_SENDS: ReadonlySet<EffectKind> = new Set((Object.keys(EFFECT_RULES) as EffectKind[]).filter((k) => EFFECT_RULES[k].ledger));
/** Made on the LMS with a number that prints or assigns it: his word that it is there needs the number he saw (R35). Only a clinic may show none. */
export const NUMBER_SEEN: Readonly<Partial<Record<EffectKind, "needed" | "may_be_missing">>> = { clinic: "may_be_missing", exam_paper: "needed" };
/** Whether `his_word` is missing the LMS number required for this kind (R35). */
export function numberMissing(kind: EffectKind, happened: boolean, number?: string, noNumber?: boolean): boolean {
  const rule = NUMBER_SEEN[kind];
  return happened && !number && Boolean(rule) && !(noNumber && rule === "may_be_missing");
}
