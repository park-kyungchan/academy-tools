/** What is different on another host. Read once at the start; a wrong file stops the start and names the member. */
import { readFileSync } from "node:fs";
import { z } from "zod";

const path = z.string().startsWith("/");
export const runnerSettings = z.strictObject({
  /** The engine, and the directory of its store. */
  ont: path.default("/usr/local/bin/ont"), store: path,
  /** Own files: the journal, the files he approved by digest. Holds texts of pupils: mode 0700. No restore of the store touches it. */
  state: path,
  /**
   * Where each attempt gets a directory of its own for `edu-ops`. Its worker must be able to go in, so nothing above it may be closed to
   * others; and Drive takes a file only from below /tmp or the artifacts of the academy.
   */
  plans: path.refine((p) => !p.startsWith("/root") && /^[A-Za-z0-9._/-]{1,100}$/.test(p) && !p.split("/").includes(".."), "not below /root, plain letters, at most 100"),
  edu_ops: path.default("/usr/local/bin/edu-ops"), drive_upload: path.default("/usr/local/bin/academy-gdrive-upload"),
  /** The account that `edu-ops` works as; it gets the directories of the plans. Left out where it is our own. */
  worker: z.strictObject({ uid: z.number().int().min(0), gid: z.number().int().min(0) }).optional(),
  /** `off`: every kind is locked, whatever the store says, so that a copy of the store sends nothing. Which kinds are open stands in the store alone (contract R17). */
  effects: z.enum(["on", "off"]).default("off"),
  /** The service's file of the presses that were kept. With our own journal it shows what a store that came back has lost (contract R52, R53). */
  presses: path,
  /** Addresses by name, such as `"printer:bench": "192.0.2.10"`. A printer without a line is refused, never replaced by another. */
  addresses: z.record(z.string(), z.string().min(1)).default({}),
  /** Where the service asks for facts, and where it reads how the LMS is. Both belong into a directory that goes with the process. */
  socket: path.optional(), runner_says: path.optional(),
  /** How often a record that waits for its row looks for it. */
  row_every_s: z.number().int().min(60).default(900),
  /** Host names from which item cards may be fetched over HTTPS. Default matches `edu-ops` (`storage.studyq.net`). */
  card_hosts: z.array(z.string().regex(/^[A-Za-z0-9.-]+$/)).default(["storage.studyq.net"]).transform((hs) => hs.map((h) => h.toLowerCase())),
});
export type RunnerSettings = z.infer<typeof runnerSettings>;

export function readSettings(file: string): RunnerSettings {
  const r = runnerSettings.safeParse(JSON.parse(readFileSync(file, "utf8")));
  if (!r.success) throw new Error(`${file}: ${r.error.issues.map((i) => `${i.path.join(".") || "file"}: ${i.message}`).join("; ")}`);
  return r.data;
}
