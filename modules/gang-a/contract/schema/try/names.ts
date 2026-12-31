/** Names the cases use again and again. */
import { sectionStateKey } from "../../keys.ts";
import { PUPILS } from "../../invented/class.ts";

export const TRY = { decision: "d-try", effect: "e-try" } as const;
export const SECTION = {
  vega: sectionStateKey(PUPILS.vega.key, "ZZ01|11|1"), rigel: sectionStateKey(PUPILS.rigel.key, "ZZ01|12|1"),
  altair: sectionStateKey(PUPILS.altair.key, "ZZ01|21|1"), spica: sectionStateKey(PUPILS.spica.key, "ZZ01|11|1"),
} as const;
