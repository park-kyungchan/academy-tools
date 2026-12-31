/** Which kinds of work have only their name yet (`unbuilt` in kind.ts), and what must stay shut because of it. */
import { z } from "zod";
import { EFFECT_KINDS, type EffectKind, type JobKindId } from "../vocabulary.ts";
import type { JobKind } from "./kind.ts";
import { JOBS } from "./registry.ts";

/** It takes no input at all: no draft of it can ever be asked for. A job with any real input is built, and all of `conform` holds for it. */
export const isUnbuilt = (j: JobKind): boolean => j.input instanceof z.ZodNever;
export const unbuiltIn = (jobs: readonly JobKind[]): JobKindId[] => jobs.filter(isUnbuilt).map((j) => j.id);
/** The jobs of this build that are not there yet. The installation refuses a release in which this list is not empty. */
export const UNBUILT: readonly JobKindId[] = unbuiltIn(JOBS);

/**
 * What may be handed to `buildArgv` as `unlocked`: of the kinds that the gate lets go, those that a built job carries out. A kind that
 * only an unbuilt job serves stays `kind_locked`, whatever he opened in the store.
 */
export function unlockedFor(gate: Iterable<EffectKind>, jobs: readonly JobKind[] = JOBS): ReadonlySet<EffectKind> {
  const served = new Set(jobs.filter((j) => !isUnbuilt(j)).flatMap((j) => j.effects.map((e) => e.kind)));
  return new Set([...gate].filter((k) => served.has(k) && EFFECT_KINDS.includes(k)));
}
