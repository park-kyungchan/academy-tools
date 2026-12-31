/**
 * The clinic tool inside the invented class (`screen/transport/invented.ts`): facts, `choose_clinic`, `take_out`, `leave_out`
 * and clinic effects answered as the store and the runner would, with new revisions.
 * Nobody in it exists: every key, number and label comes from `contract/invented/class.ts` or synthetic `9100000001xx`/`9400000001xx` IDs.
 */
import { BOOKS, ITEM_TYPES, ITEMS, PUPIL_LIST, PUPILS, SITTINGS, TODAY, UNITS, itemKey } from "../../contract/invented/class.ts";
import { decisionKey, leftKey, paperKey, storeRef } from "../../contract/keys.ts";
import type { BoardRow } from "../../contract/schema/functions.ts";
import type { PressAnswer } from "../../contract/messages/api.ts";
import type { Press } from "../../contract/messages/press.ts";
import { CLINIC_KINDS, type ClinicKind } from "../../contract/vocabulary.ts";
import type { InventedJobs } from "./invented-jobs.ts";
import type { JobAsk } from "./port.ts";

interface PaperState {
  key: string;
  revision: string;
  student: string;
  kind: ClinicKind;
  state: "chosen" | "on_lms" | "printed" | "marked" | "waived";
  title: string;
  sources: string[];
  section: string;
  items: string[];
  dropped: string[];
  types: string[];
  per_type: number;
  occasion: string;
  decision: string;
  made_on: string;
  lms_paper_no: string;
  clinic_attempt: string;
  drive_file: string;
}

interface SourceRow {
  sitting: string; label: string; kind: string; taken_on: string; section: string;
  answer: string; item: string; item_type: string; state: string; copied: number;
  number: number; source: string; items_total: number; items_wrong: number; grading: string;
  result: string; item_label: string; type_label: string; difficulty: string; form: string;
  section_title: string; course: string; book: string;
}

export interface InventedClinic {
  draw(ask: JobAsk): { input: Record<string, unknown>; facts: Record<string, unknown>; saw: Record<string, string> };
  answer(p: Press): PressAnswer | null;
  /** Called by `InventedJobs.step` when a `clinic` effect changes state. */
  effect(effect: string, kind: string, thing: string, state: string): void;
}

const OPEN_EFFECT = new Set(["queued", "waiting", "sending", "uncertain"]);
const UNIT_TITLE = new Map(UNITS.map((u) => [u.key, u.title]));
const TYPE_LABEL = new Map<string, string>(ITEM_TYPES.map((t) => [t.key, t.label]));

const BOOK_ROWS = UNITS.map((u, i) => ({
  key: u.key, parent: u.parent, level: u.level, title: u.title,
  printed_no: u.no, position: i + 1, page: 0, paper_no: "",
}));

const ITEM_INFO_ROWS = ITEMS.map((it) => ({
  key: it.key, label: it.label, unit: it.unit, item_type: it.type,
  item_type_label: TYPE_LABEL.get(it.type) ?? "",
  difficulty: String(it.difficulty), form: it.written ? "des" : "obj", outer_key: "",
}));

function makeSource(
  sitting: string, label: string, kind: string, taken_on: string, section: string,
  number: number, itemIdx: number, total: number, wrong: number, result: "wrong" | "blank" = "wrong",
): SourceRow {
  const it = ITEMS[itemIdx - 1]!;
  return {
    sitting, label, kind, taken_on, section,
    answer: `${sitting}|${number}`, item: it.key, item_type: it.type,
    state: "open", copied: 0, number, source: "lms", items_total: total, items_wrong: wrong,
    grading: "graded", result, item_label: it.label, type_label: TYPE_LABEL.get(it.type) ?? "",
    difficulty: String(it.difficulty), form: it.written ? "des" : "obj",
    section_title: UNIT_TITLE.get(section) ?? "", course: BOOKS[0].course, book: BOOKS[0].no,
  };
}

const INITIAL_SOURCES: Readonly<Record<string, SourceRow[]>> = {
  [PUPILS.mira.key]: [
    // Regular open wrong answers (State 1 chooser)
    makeSource(SITTINGS.mira_new, "Common divisors, step 1", "section", "2027-01-04", "ZZ01|12|1", 1, 8, 6, 1),
    makeSource(SITTINGS.mira_mid, "Common divisors, step 1", "section", "2026-12-21", "ZZ01|12|1", 5, 5, 10, 1),
    makeSource(SITTINGS.mira_old, "Prime factors, step 2", "section", "2026-11-30", "ZZ01|11|2", 4, 4, 12, 2),
    makeSource(SITTINGS.mira_old, "Prime factors, step 2", "section", "2026-11-30", "ZZ01|11|2", 9, 10, 12, 2, "blank"),
    // Two DailyTests with wrong items (excluded until "Add this DailyTest")
    makeSource("lms:910000000101", "DailyTest, Prime factors", "daily_test", "2027-01-06", "ZZ01|11|1", 1, 1, 5, 1),
    makeSource("lms:910000000102", "DailyTest, Common divisors", "daily_test", "2027-01-08", "ZZ01|12|1", 2, 2, 5, 1),
    // One test that already has a clinic on the LMS (`c-inv-made`)
    makeSource("lms:910000000103", "Divisors review", "section", "2027-01-05", "ZZ01|12|2", 2, 12, 6, 1),
  ],
  // Two more pupils, so that a class can be walked one after the other.
  [PUPILS.rigel.key]: [
    makeSource(SITTINGS.rigel, "Common divisors, step 1", "section", "2027-01-06", "ZZ01|12|1", 3, 2, 10, 1),
    makeSource("lms:910000000104", "Prime factors, step 1", "section", "2026-12-28", "ZZ01|11|1", 2, 6, 8, 2),
    makeSource("lms:910000000104", "Prime factors, step 1", "section", "2026-12-28", "ZZ01|11|1", 6, 9, 8, 2),
  ],
  [PUPILS.vega.key]: [
    makeSource(SITTINGS.vega_after, "Prime factors, step 1", "section", "2027-01-06", "ZZ01|11|1", 2, 1, 8, 5),
    makeSource("lms:910000000105", "Common divisors, step 2", "section", "2027-01-08", "ZZ01|12|2", 4, 3, 10, 1),
    makeSource("lms:910000000106", "DailyTest, Prime factors", "daily_test", "2027-01-08", "ZZ01|11|1", 5, 7, 5, 1),
  ],
};

function paperRow(p: PaperState): BoardRow {
  return {
    part: "paper", student: p.student, key: p.key, revision: p.revision, about: p.section,
    label: p.title, state: p.state, kind: p.kind, day: p.made_on, n: p.items.length,
    text: p.lms_paper_no, early: 0, copied: 0, was: "",
  };
}

function paperObj(p: PaperState) {
  return {
    key: p.key, revision: p.revision,
    props: {
      kind: p.kind, state: p.state, title: p.title,
      sources: p.sources.map((s) => storeRef("sitting", s)),
      items: p.items.map((k) => storeRef("item", k)),
      dropped: p.dropped.map((k) => storeRef("item", k)),
      types: p.types.map((t) => storeRef("item_type", t)),
      per_type: p.per_type,
      occasion: p.occasion,
      made_on: p.made_on,
      ...(p.section ? { section: storeRef("book_unit", p.section) } : {}),
      ...(p.lms_paper_no ? { lms_paper_no: p.lms_paper_no } : {}),
      ...(p.clinic_attempt ? { clinic_attempt: p.clinic_attempt } : {}),
      ...(p.drive_file ? { drive_file: p.drive_file } : {}),
    },
  };
}

function findStub(edits: Record<string, unknown>, sources: readonly SourceRow[]) {
  const weak = Boolean(edits["weak_concept"]);
  const tray = typeof edits["tray"] === "string" ? edits["tray"] : "wrong_items";
  if (!weak && tray === "wrong_items") return null;
  const wantedTypes = new Set(sources.map((s) => s.item_type));
  const pool = ITEMS.slice(10, 26).filter((it) => weak || wantedTypes.size === 0 || wantedTypes.has(it.type));
  return {
    items: pool.map((it) => ({
      key: it.key, label: TYPE_LABEL.get(it.type) ?? it.label, type: it.type,
      difficulty: String(it.difficulty), form: it.written ? "des" : "obj", met: "no",
    })),
    totalCount: pool.length,
    missing: { nothing: true, types: [] },
  };
}

export function inventedClinic(jobs: InventedJobs, revision: () => string, rows: (put: BoardRow[], gone: BoardRow[]) => void): InventedClinic {
  const papers = new Map<string, PaperState>([
    ["c-inv-made", {
      key: "c-inv-made", revision: "inv-paper-made-1", student: PUPILS.mira.key,
      kind: "wrong_items", state: "on_lms", title: "Divisors review clinic",
      sources: ["lms:910000000103"], section: "ZZ01|12|2",
      items: [itemKey(12)], dropped: [], types: [], per_type: 1,
      occasion: "book_or_lesson", decision: "d-inv-made", made_on: "2027-01-09",
      lms_paper_no: "940000000103", clinic_attempt: "", drive_file: "",
    }],
    ["c-try", {
      key: "c-try", revision: "inv-paper-try-1", student: PUPILS.mira.key,
      kind: "similar_items", state: "chosen", title: "Clinic A",
      sources: [SITTINGS.mira_old], section: "ZZ01|11|2",
      items: [], dropped: [], types: [ITEM_TYPES[0].key], per_type: 1,
      occasion: "book_or_lesson", decision: "d-inv-try", made_on: TODAY,
      lms_paper_no: "", clinic_attempt: "", drive_file: "",
    }],
  ]);
  const studentRev = new Map(PUPIL_LIST.map((p) => [p.key, `inv-stu-${p.key}`]));
  const lmsByPupil = new Map(PUPIL_LIST.map((p) => [p.key, p.lms]));
  let madeSeq = 200;

  const isMade = (p: PaperState): boolean =>
    p.state === "on_lms" || Boolean(p.lms_paper_no || p.clinic_attempt);
  const effectFor = (paper: string) =>
    [...jobs.lines.values()].findLast((l) => l.kind === "clinic" && l.thing === paper && l.state !== "cancelled" && l.state !== "replaced");
  const isBeingMade = (p: PaperState): boolean => {
    const l = effectFor(p.key);
    return l !== undefined && OPEN_EFFECT.has(l.state);
  };
  const livePapers = (student: string): PaperState[] =>
    [...papers.values()]
      .filter((p) => p.student === student && p.state !== "marked" && p.state !== "waived")
      .sort((a, b) => (a.made_on === b.made_on ? a.key.localeCompare(b.key) : b.made_on.localeCompare(a.made_on)));

  const sameSourcePaper = (student: string, kind: string, sources: readonly string[], ignore?: string): PaperState | undefined =>
    livePapers(student).find((p) => p.key !== ignore && p.kind === kind && p.sources.some((s) => sources.includes(s)));

  return {
    draw(ask: JobAsk) {
      const student = typeof ask.input["student"] === "string" && ask.input["student"] ? ask.input["student"] : PUPILS.mira.key;
      const day = typeof ask.input["day"] === "string" && ask.input["day"] ? ask.input["day"] : jobs.on.day;
      const rawPaper = ask.input["paper"];
      const paper = typeof rawPaper === "string" && rawPaper.length > 0 ? rawPaper : undefined;
      const lms = lmsByPupil.get(student) ?? PUPILS.mira.lms;
      const stuRev = studentRev.get(student) ?? "inv-stu-0";
      const sources = INITIAL_SOURCES[student] ?? [];
      const open = livePapers(student);

      const unfinished = open.flatMap((p) => {
        const made = isMade(p) ? "made" : isBeingMade(p) ? "being_made" : "no";
        const out = p.state === "printed" || Boolean(p.drive_file) ? 1 : 0;
        return (p.sources.length ? p.sources : [""]).map((source) => ({
          paper: p.key, revision: p.revision, kind: p.kind, state: p.state,
          decision: p.decision, source, made, out, made_on: p.made_on,
        }));
      });

      const papers_open = open.map((p) => ({
        key: p.key, student: p.student, title: p.title, kind: p.kind, state: p.state,
        section: p.section, level: "", first_no: "", item_count: p.items.length ? String(p.items.length) : "",
        lms_paper_no: p.lms_paper_no, sheet: "", on_drive: p.drive_file ? 1 : 0,
        items: JSON.stringify(p.items.map((k) => storeRef("item", k))),
        types: JSON.stringify(p.types.map((t) => storeRef("item_type", t))),
        per_type: p.per_type,
        dropped: JSON.stringify(p.dropped.map((k) => storeRef("item", k))),
        made_on: p.made_on,
      }));

      const activePaper = typeof ask.edits["paper"] === "string" && ask.edits["paper"] ? ask.edits["paper"] : paper;
      const active = activePaper ? papers.get(activePaper) : undefined;
      const effRows: BoardRow[] = [...jobs.lines.values()]
        .filter((l) => l.kind === "clinic" && l.subject === student && l.state !== "cancelled" && l.state !== "replaced")
        .map((l) => ({
          part: "effect", student, key: l.effect, revision: "inv-eff", about: l.thing,
          label: l.code, state: l.state, kind: l.kind, day: l.day, n: 0, text: "", early: 0, copied: 0, was: "",
        }));

      const board: BoardRow[] = [
        { part: "pupil", student, key: student, revision: stuRev, about: "", label: PUPIL_LIST.find((x) => x.key === student)?.name ?? student, state: "active", kind: "", day, n: 0, text: "", early: 0, copied: 0, was: "" },
        { part: "book", student, key: `${student}|ZZ01`, revision: "inv-b-1", about: "ZZ01", label: BOOKS[0].title, state: "in_use", kind: "main", day, n: 0, text: "ZZ01|12", early: 0, copied: 0, was: "" },
        ...open.map(paperRow),
        ...effRows,
      ];

      const saw: Record<string, string> = { [`student:${student}`]: stuRev };
      for (const p of open) saw[`paper:${p.key}`] = p.revision;
      if (active) saw[`paper:${active.key}`] = active.revision;

      return {
        input: { student, lms, day, ...(paper ? { paper } : {}) },
        facts: {
          ...(active ? { paper: paperObj(active) } : {}),
          unfinished,
          papers_open,
          sources,
          board,
          book: BOOK_ROWS,
          items_info: ITEM_INFO_ROWS,
          paper_out: active && (active.state === "printed" || Boolean(active.drive_file)) ? 1 : 0,
          paper_sheet: [],
          met_items: [],
          found: findStub(ask.edits, sources),
        },
        saw,
      };
    },

    answer(p: Press): PressAnswer | null {
      const no = (code: string): PressAnswer => ({ is: "refused", tap: p.tap, code });
      const kept = (revisions: Record<string, string>): PressAnswer => ({ is: "kept", tap: p.tap, again: false, seq: 0, revisions });

      if (p.do === "choose_clinic") {
        if (jobs.store === "restored") return no("store_restored");
        if (p.replaces !== undefined) {
          const old = papers.get(p.replaces);
          if (!old) return no("paper_missing");
          const seenRev = p.saw[`paper:${old.key}`];
          if (seenRev !== undefined && seenRev !== old.revision) {
            return { is: "question", tap: p.tap, code: "changed_since", now: [{ object: `paper:${old.key}`, revision: old.revision, label: old.state, at: jobs.on.now(), device: "phone" }], choices: ["keep_theirs", "take_mine", "look"] };
          }
          if (old.state !== "waived" && p.decided.supersedes && !p.decided.correction) return no("correction_missing");
        }
        const clash = sameSourcePaper(p.student, p.kind, p.sources, p.replaces);
        if (clash) return no("clinic_chosen_already");

        const key = paperKey(p.tap);
        const rev = revision();
        const next: PaperState = {
          key, revision: rev, student: p.student, kind: p.kind, state: "chosen",
          title: p.title, sources: [...p.sources], section: p.section ?? "",
          items: [...p.items], dropped: [...p.dropped], types: [...p.types], per_type: p.per_type ?? 1,
          occasion: p.occasion, decision: decisionKey(p.tap), made_on: p.on,
          lms_paper_no: "", clinic_attempt: "", drive_file: "",
        };
        papers.set(key, next);
        const put: BoardRow[] = [paperRow(next)];
        const gone: BoardRow[] = [];
        const revs: Record<string, string> = { [`paper:${key}`]: rev };
        if (p.replaces !== undefined) {
          const old = papers.get(p.replaces)!;
          old.state = "waived";
          old.revision = revision();
          revs[`paper:${old.key}`] = old.revision;
          gone.push(paperRow(old));
        }
        rows(put, gone);
        return kept(revs);
      }

      if (p.do === "take_out") {
        if (jobs.store === "restored") return no("store_restored");
        const paper = papers.get(p.paper);
        if (!paper) return no("paper_missing");
        if (!CLINIC_KINDS.includes(paper.kind)) return no("not_a_clinic");
        const seenRev = p.saw[`paper:${paper.key}`];
        if (seenRev !== undefined && seenRev !== paper.revision) {
          return { is: "question", tap: p.tap, code: "changed_since", now: [{ object: `paper:${paper.key}`, revision: paper.revision, label: paper.state, at: jobs.on.now(), device: "phone" }], choices: ["keep_theirs", "take_mine", "look"] };
        }
        if (p.dropped.some((x) => !p.items.includes(x))) return no("items_unknown");
        const items = p.items.filter((x) => !p.dropped.includes(x));
        if (items.length === 0) return no("clinic_empty");
        paper.items = items;
        paper.dropped = [...new Set([...paper.dropped.filter((x) => !p.items.includes(x)), ...p.dropped])];
        paper.revision = revision();
        rows([paperRow(paper)], []);
        return kept({ [`paper:${paper.key}`]: paper.revision });
      }

      if (p.do === "leave_out" && p.what === "paper") {
        if (jobs.store === "restored") return no("store_restored");
        const paper = papers.get(p.object);
        if (!paper) return no("paper_missing");
        if (!p.in_force || paper.state === "marked") return no("not_backwards");
        const k = leftKey(p.what, p.object);
        const lRev = revision();
        jobs.beside.left_out = [{ key: k, revision: lRev, what: p.what, object: p.object, student: p.student ?? paper.student, on_day: p.on, in_force: 1 }, ...jobs.beside.left_out.filter((x) => x.key !== k)];
        jobs.tellBeside();
        const revs: Record<string, string> = { [`left_out:${k}`]: lRev };
        if (paper.state !== "waived") {
          paper.state = "waived";
          paper.revision = revision();
          revs[`paper:${paper.key}`] = paper.revision;
          rows([], [paperRow(paper)]);
        }
        return kept(revs);
      }

      if (p.do === "request_effect" && p.kind === "clinic") {
        const key = p.paper ?? p.thing;
        const paper = papers.get(key);
        if (!paper) return no("paper_missing");
        const clash = sameSourcePaper(p.subject, paper.kind, paper.sources, paper.key);
        if (isMade(paper) || isBeingMade(paper) || (clash && (isMade(clash) || isBeingMade(clash)))) {
          return no("clinic_made_already");
        }
        return null; // hand off to `InventedJobs.answer` for gate/restore/effect creation
      }

      return null;
    },

    effect(_effect: string, kind: string, thing: string, state: string): void {
      if (kind !== "clinic" || !thing || state !== "confirmed") return;
      const paper = papers.get(thing);
      if (!paper) return;
      paper.state = "on_lms";
      paper.lms_paper_no = paper.lms_paper_no || `940000000${++madeSeq}`;
      paper.revision = revision();
      rows([paperRow(paper)], []);
    },
  };
}
