/**
 * What his press approves, as one digest. Runs in the service and the runner (node:crypto), never in the
 * page: the page sends back the digest it was shown together with the text.
 */
import { createHash } from "node:crypto";
import { canonical } from "../canonical.ts";

export { canonical };

export interface Approval {
  kind: string;
  subject: string;
  thing: string;
  day: string;
  recipient: string;
  /** Exactly what goes out, as the kind's content schema gives it. */
  content: unknown;
}

export const sha256 = (text: string): string => createHash("sha256").update(text, "utf8").digest("hex");

/** The version stands inside, so a later change of the form can never equal an old approval. */
export function approvalDigest(a: Approval): string {
  const { kind, subject, thing, day, recipient, content } = a;
  return sha256(canonical({ v: 1, kind, subject, thing, day, recipient, content }));
}

/** The `base` of an effect, from the text a job gives for the other side. No row and an empty row are the same: "". */
export const baseDigest = (text: string): string => (text === "" ? "" : sha256(text));
