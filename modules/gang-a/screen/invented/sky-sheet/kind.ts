/** A second invented job, without an effect outside: papers to be marked on the pad, and cards to choose from. It shows the two shared views to a part that needs them. */
import { z } from "zod";
import type { Draft, JobKind } from "../../../contract/job/kind.ts";
import type { View } from "../../../contract/messages/api.ts";

const input = z.object({ student: z.string().min(1), day: z.string() });
const edits = z.object({ marks: z.record(z.string(), z.record(z.string(), z.enum(["wrong", "blank"]))).optional(), taken: z.array(z.string()).optional() });
export interface Content { taken: string[] }
type I = z.infer<typeof input>; type E = z.infer<typeof edits>;
const derive = (i: I, _f: object, e: E): Draft<Content> => ({ subject: i.student, student: i.student, thing: "", day: i.day, recipient: "", content: { taken: e.taken ?? [] }, base: "", stops: [], decisions: [], sittings: [] });
const view = (): View => ({ title: "sky_sheet", pages: [{ blocks: [{ is: "text", word: "sky_sheet", text: "Three papers and one test" }] }], presses: [] });
const one = (stops: string[] = []) => ({ input: { student: "p-invented-1", day: "2027-01-11" }, facts: {}, edits: {}, stops, ends: "confirmed" as const });
export const skySheet = { id: "sky_sheet", input, facts: z.object({}), edits, reads: () => [], derive, view, effects: [], press: () => null, fixtures: { ok: one(), refused: one(), drift: one(), unverified: one() } } as unknown as JobKind;
