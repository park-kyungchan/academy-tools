/** For each kind of effect one press that the store takes, through draft and service as in the contract's own rig. */
import { EFFECT_KINDS, type EffectKind } from "../../contract/vocabulary.ts";
import { EXAM, itemKey, PUPILS, SITTINGS, TODAY } from "../../contract/invented/class.ts";
import { reportForm } from "../../contract/invented/report.ts";
import type { PlannedPress } from "../../contract/invented/day.ts";
import { inventedPdf } from "../../contract/job/conform.ts";
import { jobOf } from "../../contract/job/registry.ts";
import { recordKey, paperKey } from "../../contract/keys.ts";
import type { PressAnswer } from "../../contract/messages/api.ts";
import type { Rig } from "../../contract/tests/rig.ts";

export type Who = keyof typeof PUPILS;
export const of = (p: Who, day = TODAY) => ({ student: PUPILS[p].key, lms: PUPILS[p].lms, day });
export const row = { progress: "Prime factors, step 2", homework: "- step 2", attendance: "Y" };
export const SECRET = "Prime factors, a text about one pupil";
const said = { proposal_by: "nobody" as const, seen: [], options: ["done", "open"], blind: false, on_paper_first: false, expected: "first tries right later", check_on: "2027-02-22" };

export function pdfs(r: Rig, ...pages: number[]) {
  const dir = r.dir(), files = pages.map((n, i) => ({ ...inventedPdf(dir, `sheet-${i}.pdf`, n), role: "student" as const }));
  for (const f of files) r.files.set(f.sha256, `${dir}/${f.name}`);
  return { files, printers: [{ name: "bench", state: "ready" }, { name: "window", state: "ready" }] };
}
/** The command of `edu-ops` that does it, as the modes of the false one name it. */
export const DOES: Readonly<Record<EffectKind, string>> = {
  daily_record: "dailyrecord apply", clinic: "clinic save", print: "print apply", study_report: "studyreport save", alimtalk: "alimtalk send", exam_paper: "exam save", exam_assign: "exam assign", cism: "cism save", drive: "academy-gdrive-upload",
};
/** Presses for `who`, or for the class where the kind knows no pupil. The world outside is as it must be for the press to be sensible. */
export async function pressEach(r: Rig, kind: EffectKind, tap: string, who: Who = "vega", as: "paper" | "pool" = "paper"): Promise<PressAnswer> {
  const at = `${PUPILS[who].lms}|${TODAY}`;
  switch (kind) {
    case "daily_record":
      r.send({ do: "write_record", tap: `${tap}-w`, device: "pc", student: PUPILS[who].key, day: TODAY, text: { progress: SECRET, homework: "- step 2", lesson_memo: "", attendance: "Y" } } as PlannedPress);
      return await r.press("daily_record", tap, { ...of(who), first_day: false }, {});
    case "study_report":
      r.world.rows[at] ??= row;
      return await r.press("study_report", tap, { ...of(who), sittings: [] }, { total: "A" });
    case "alimtalk":
      r.world.rows[at] ??= row; r.world.reports[at] ??= reportForm(PUPILS[who].lms, row, "A");
      return await r.press("alimtalk", tap, of(who), {});
    case "clinic": {
      r.send({ do: "choose_clinic", tap: `${tap}-c`, device: "pc", decided: said, student: PUPILS[who].key, kind: "similar_items", occasion: "weak_concept", title: "Clinic A", sources: [SITTINGS.mira_mid], items: [itemKey(11)], types: [], dropped: [], on: TODAY } as unknown as PlannedPress);
      return await r.press("clinic", tap, { ...of(who), paper: paperKey(`${tap}-c`) }, { make: { by: "similar", testing: "910000000005", mode: "multiply", count: 1 } });
    }
    case "print": return await r.press("print", tap, { subject: "class:one", day: TODAY, thing: tap }, { printer: "bench" }, pdfs(r, 4, 2));
    case "cism":
      r.send({ do: "write_cism", tap: `${tap}-w`, device: "pc", week: TODAY, fields: ["i_1", "s_1"].map((field) => ({ field, before: "", proposal: "", text: `Text of ${field}`, evidence: [recordKey(PUPILS.vega.key, TODAY)] })) } as PlannedPress);
      return await r.press("cism", tap, { teacher: "t-1", week: TODAY }, { texts: {} });
    case "exam_paper": case "exam_assign": {
      if (kind === "exam_paper") {
        // An exam is chosen with all three of its numbers, and the third still lacks its purpose (contract R64).
        r.send({ do: "set_exam_slot", tap: `${tap}-s`, device: "pc", paper: EXAM, number: 3, candidates: [itemKey(23)], item: itemKey(23), meant_to_catch: "Takes one for a prime number", expected_percent: 50 } as unknown as PlannedPress);
        r.send({ do: "choose_exam_items", tap: `${tap}-i`, device: "pc", decided: { ...said, options: ["3"] }, paper: EXAM, items: [21, 22, 23].map(itemKey) } as unknown as PlannedPress, [`paper:${EXAM}`]);
      }
      // Only a paper that has its number can be assigned: the one of `OPENED`.
      const j = jobOf("exam_paper")!, f = kind === "exam_paper" ? j.fixtures.ok : { ...j.fixtures.drift, input: { ...(j.fixtures.drift.input as object), paper: "c-invented-opened" } };
      const poolFacts = (facts: unknown) => {
        const raw = facts as { slots: Record<string, unknown>[] };
        return { ...raw, slots: raw.slots.map((s) => ({ ...s, form: "sbj" })) };
      };
      return await pressDrawn(r, tap, j, as === "pool" ? { ...f, facts: poolFacts(f.facts), edits: { as } } : f);
    }
    case "drive": {
      const book = `${PUPILS.deneb.key}|ZZ02`;
      r.send({ do: "move_book_report", tap: `${tap}-g`, device: "pc", book_report: book, state: "go_on", on: TODAY, gaps: ["ZZ02|10|1"] } as unknown as PlannedPress, [`book_report:${book}`]);
      const j = jobOf("book_report")!, f = j.fixtures.ok, dir = r.dir(), pdf = inventedPdf(dir, "book-report.pdf", 4);
      r.files.set(pdf.sha256, `${dir}/book-report.pdf`);
      return await pressDrawn(r, tap, j, { ...f, facts: { ...(f.facts as object), pdf: { outputPath: `${dir}/book-report.pdf`, sha256: pdf.sha256, pages: 4 } } });
    }
  }
}
/** From the facts of a fixture, where the store of the invented class has none of its own. */
async function pressDrawn(r: Rig, tap: string, j: NonNullable<ReturnType<typeof jobOf>>, f: { input: unknown; facts: unknown; edits: unknown }): Promise<PressAnswer> {
  const { baseDigest } = await import("../../contract/effect/approval.ts"), { drawn } = await import("../../contract/job/drawn.ts");
  const d = j.derive(f.input, f.facts, f.edits), { sees: _, ...press } = j.press(f.input, d, f.facts);
  return r.send({ ...press, base: baseDigest(d.base), tap, device: "pc" } as unknown as PlannedPress, [], () => drawn(j, f.input, f.facts, f.edits));
}
export const KINDS = EFFECT_KINDS;
