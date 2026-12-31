/**
 * What a job wants to know and no page can: the number of the pupil on the LMS, whether this is his first day, the tests behind a text,
 * the course and book of a report (jobs.md, "The page"). Each is found by the name of the member the job asks for; no job is named here.
 */
import { z } from "zod";
import { decidedBetween } from "../contract/job/parts.ts";
import type { JobKind } from "../contract/job/kind.ts";
import { recordKey, storeRef, studentBookKey } from "../contract/keys.ts";
import { addDays } from "../contract/rules.ts";
import type { Store } from "./store.ts";

type Given = Readonly<Record<string, unknown>>;
const text = (v: unknown): string => (typeof v === "string" ? v : "");
const list = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? (v as Record<string, unknown>[]) : []);

/** Null: nobody here knows it, and the job says that its input does not fit. */
type Filler = (given: Given, store: Store) => Promise<unknown>;
/** The book of a report, `<pupil>|<edition>`: the course stands on the edition, the number of the book on the pupil's book or in what the copy brought. */
async function bookOf(given: Given, store: Store): Promise<{ course: string; book: string } | null> {
  const student = text(given["student"]), report = text(given["report"]), edition = report.startsWith(`${student}|`) ? await store.get("book_edition", report.slice(student.length + 1)) : null, course = text(edition?.props["course_key"]);
  if (course === "") return null;
  // A reading keeps the number on the book of the pupil; the binding of version 6 is what the copy left.
  const sb = await store.get("student_book", studentBookKey(student, report.slice(student.length + 1)));
  const own = sb?.props["state"] === "taken_back" ? "" : text(sb?.props["book_no"]);
  if (own !== "") return { course, book: own };
  const his = (await store.naming("textbook_binding", "student", storeRef("student", student))).filter((b) => b.props["course_key"] === course);
  const one = his.find((b) => b.props["status"] === "active") ?? his[0];
  return { course, book: one ? text(one.props["book_no"]) : "" };
}
const FILL: Readonly<Record<string, Filler>> = {
  lms: async (g, s) => text((await s.get("student", text(g["student"])))?.props["student_id"]),
  /** The LMS has no lesson before it, so there is no homework to grade. */
  first_day: async (g, s) => {
    const days = list(await s.fn("sql_enrollments", { student: g["student"] })).map((r) => text(r["from_on"])).filter((d) => d !== "").sort();
    return days.length > 0 && days[0] === g["day"];
  },
  name: async (g, s) => (await s.get("student", text(g["student"])))?.props["name"] ?? null,
  title: async (g, s) => {
    const student = text(g["student"]), report = text(g["report"]);
    return report.startsWith(`${student}|`) ? (await s.get("book_edition", report.slice(student.length + 1)))?.props["label"] ?? null : null;
  },
  course: async (g, s) => (await bookOf(g, s))?.course ?? "",
  book: async (g, s) => (await bookOf(g, s))?.book ?? "",
};
/** Derived like the decisions (contract R48); the page may add one and never takes one out. */
async function sittingsBehind(g: Given, store: Store): Promise<string[]> {
  const student = text(g["student"]), day = text(g["day"]), between = decidedBetween(day);
  const decisions = list(await store.fn("sql_decisions_of_day", { student, ...between })).map((d) => text(d["key"]));
  const behind = list(await store.fn("sql_sittings_behind", { student, from_on: day, until_on: addDays(day, 1), ...between, decisions, records: [recordKey(student, day)] })).map((t) => text(t["key"]));
  return [...new Set([...(Array.isArray(g["sittings"]) ? (g["sittings"] as string[]) : []), ...behind])];
}

export type Filled = { input: Record<string, unknown> } | { code: string };
/** `code`: the pupil is taken in by name only, and this job is nothing without a number (contract R13). */
export async function fillInput(j: JobKind, given: Given, store: Store): Promise<Filled> {
  const input: Record<string, unknown> = { ...given }, shape = j.input instanceof z.ZodObject ? (j.input.shape as Record<string, z.ZodType>) : {};
  for (const [member, of] of Object.entries(FILL)) {
    // What the page may leave out by itself is no question to us.
    if (!Object.hasOwn(shape, member) || shape[member]!.safeParse(undefined).success) continue;
    // What the store knows, only the store says: a caller's own value never wins over the store.
    delete input[member];
    // Without the pupil and his day there is nothing to look up: the input does not fit, and says where.
    if (typeof input["student"] !== "string" || ("day" in shape && !shape["day"]!.safeParse(input["day"]).success)) continue;
    const found = await of(input, store);
    if (member === "lms" && found === "" && !shape[member]!.safeParse("").success) return { code: "not_known_there" };
    if (found !== null) input[member] = found;
  }
  if (Object.hasOwn(shape, "sittings") && typeof input["student"] === "string" && shape["day"]?.safeParse(input["day"]).success) input["sittings"] = await sittingsBehind(input, store);
  return { input };
}
