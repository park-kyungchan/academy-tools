/** What is different on another host. Read once at the start; a wrong file stops the start and names the member. */
import { readFileSync } from "node:fs";
import { z } from "zod";

const path = z.string().startsWith("/");
export const serviceSettings = z.strictObject({
  /** The socket `tailscale serve` hands requests to. Its directory must exist. The process listens nowhere else. */
  socket: path,
  /** The engine, and the directory of its store. */
  ont: path.default("/usr/local/bin/ont"), store: path,
  /** Own files: waiting taps, his look, the work log, photos. Holds words about pupils: mode 0700. */
  state: path,
  /** The built page; without it only the calls are answered. */
  page: path.optional(),
  /** The address of the page as the browser writes it, such as `https://host.tailnet.ts.net`. */
  origin: z.url({ protocol: /^https$/ }).refine((o) => new URL(o).origin === o, "scheme and host only, no slash at the end"),
  /** Login in the tailnet -> key of the teacher in the store. Nobody else is answered. */
  logins: z.record(z.string().min(3), z.string().min(1)).refine((l) => Object.keys(l).length > 0, "name at least one login").transform((l) => Object.fromEntries(Object.entries(l).map(([k, v]) => [k.toLowerCase(), v]))),
  /** `off`: every kind of effect is locked, whatever the store says, so that a copy of the store sends nothing (contract R17). Which kinds are open stands in the store alone. */
  effects: z.enum(["on", "off"]).default("off"),
  /** The runner's file of calls. With our own `presses` it shows that a store came back from a dump (contract R52); a service that cannot look is not started. */
  journal: path,
  /** Our own file of every press that was kept, which the runner reads. Left out, it is `presses` in `state`. */
  presses: path.optional(),
  /** The first day he works with the app (R12, R59): nothing left half done before it hangs out. Without it nothing older than today. */
  first_day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  zone: z.string().default("Asia/Seoul").refine((zone) => { try { new Intl.DateTimeFormat("en", { timeZone: zone }); return true; } catch { return false; } }, "no such time zone"),
  /** The socket of the runner, which reads the LMS, files and printers for us. Without it such a fact is `not_known_yet`. */
  runner: path.optional(),
  /** Where the runner says how the LMS is and how far a long job has come (`runnerSays`). */
  runner_says: path.optional(),
  /** When false, `clinic_from_wrong` still emits its list, but is not counted as a rule's case and stops nothing. Default false. */
  clinic_from_wrong_counts: z.boolean().default(false),
  /** When true, `homework_amount` is always hidden and `done_all_solved` is never sent to the page (kept internally for snapshots). Default true. */
  by_hand: z.boolean().default(true),
});
export type ServiceSettings = z.infer<typeof serviceSettings>;

export function readSettings(file: string): ServiceSettings {
  const r = serviceSettings.safeParse(JSON.parse(readFileSync(file, "utf8")));
  if (!r.success) throw new Error(`${file}: ${r.error.issues.map((i) => `${i.path.join(".") || "file"}: ${i.message}`).join("; ")}`);
  return r.data;
}

/** The runner writes this file whole and renames it into place. Without it the LMS counts as away. */
export const runnerSays = z.object({
  lms: z.enum(["here", "busy", "away"]),
  progress: z.array(z.object({ job: z.string(), word: z.string(), n: z.number(), of: z.number() })).max(20).default([]),
});
