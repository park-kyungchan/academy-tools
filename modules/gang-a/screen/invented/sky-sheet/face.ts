/** The face of the second invented job: how a part uses the pad and the cards. Marks and choices are edits of its draft; the pad's key is a press of its own. */
import type { Face } from "../../frame.ts";
import type { OpenJob } from "../../job.ts";
import { cards, type ItemCard } from "../../views/items.ts";
import { markedAs, pad, runsOf, type Marks, type PaperOnDesk } from "../../views/pad.ts";

export const PAPERS: readonly PaperOnDesk[] = [
  { key: "paper-1", title: "Winter stars", daily: false, first: 1, count: 4, sheet: "print-1", days: 5 }, { key: "paper-2", title: "Moon and tide", daily: false, first: 5, count: 4, sheet: "print-1", days: 5 },
  { key: "paper-3", title: "Shadows", daily: false, first: 9, count: 6, sheet: "print-1", days: 5 }, { key: "paper-4", title: "DailyTest: the planets", daily: true, count: 8, sheet: "print-1", days: 2 },
];
const CARDS: readonly ItemCard[] = [
  { key: "sky-101", label: "Item 7", reason: "Wrong on Jan 5, 2 of 3", facts: ["Hard", "Short answer"] }, { key: "sky-102", label: "Item 9", reason: "The same kind", facts: ["Middle"], met: "2027-01-05" }, { key: "sky-103", label: "Item 12", reason: "The same kind", off: "met_before" },
];
type AllMarks = Record<string, Record<string, "wrong" | "blank">>;
const marksOf = (job: OpenJob, id: string): Marks => new Map(Object.entries((job.edits["marks"] as AllMarks | undefined)?.[id] ?? {}).map(([n, m]) => [Number(n), m]));
const face: Face = {
  kind: "sky_sheet", sign: "M5 3h14v18H5zM8 8h.01M12 8h.01M16 8h.01M8 12h.01M12 12h.01M16 12h.01M8 16h.01",
  waits: () => false, input: (p, _row, day) => (p ? { student: p.key, day } : null),
  draw: (job) => [
    pad(job.desk, job.typed, {
      runs: runsOf(PAPERS), marks: (r) => marksOf(job, r.id), keep: (r) => job.give(markedAs(r, marksOf(job, r.id), job.day)),
      mark: (r, n, m) => { const all = (job.edits["marks"] as AllMarks | undefined) ?? {}, { [String(n)]: _was, ...rest } = all[r.id] ?? {}; job.set({ marks: { ...all, [r.id]: m ? { ...rest, [String(n)]: m } : rest } }); },
      answers: job.typed.get("shine") === "yes" ? () => new Map(Array.from({ length: 13 }, (_, i) => [i + 1, String((i * 7) % 5 + 1)])) : undefined,
    }),
    cards(job.desk, job.typed, { list: CARDS, taken: (k) => ((job.edits["taken"] as string[] | undefined) ?? []).includes(k), take: (k) => { const l = (job.edits["taken"] as string[] | undefined) ?? []; job.set({ taken: l.includes(k) ? l.filter((x) => x !== k) : [...l, k] }); } }),
  ],
  words: { sky_sheet: ["Sky sheet", "하늘 시험지"] },
};
export default face;
