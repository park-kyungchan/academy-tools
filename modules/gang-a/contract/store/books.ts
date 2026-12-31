/**
 * Books, their editions and units from the structure files of `edu-ops`, and the actions that keep them (R57). A checkout holds
 * invented books; a release holds the real ones, which `gang-a-install` puts there and `check-books.ts` proves. The runner and
 * the copy both come here, so that a book has one key however it reached the store.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { StoreAction } from "../effect/store.ts";
import { storeRef as ref } from "../keys.ts";

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any -- the structure files are data
const DATA = join(import.meta.dir, "../../../academy-workbench/tools/edu-ops/data");
const fileOf = (name: string): Any => JSON.parse(readFileSync(join(DATA, name), "utf8"));
export const bookFiles = (): { lms: Any; pinned: Any } => ({ lms: fileOf("textbook-structure-lms.json"), pinned: fileOf("textbook-structure.json") });

const LETTERS = "abcdefghjkmnpqrstuvwxyz23456789";
/** A key without meaning, always the same for the same source, so that a second reading finds what the first made. */
export function steadyKey(prefix: string, source: string): string {
  const h = createHash("sha256").update(source).digest();
  return `${prefix}-${Array.from(h.subarray(0, 14), (b) => LETTERS[b % 31]).join("")}`;
}

export interface Course { courseKey: string; name: string }
export interface Unit { key: string; parent: string; level: "large" | "middle" | "small" | "section"; title: string; no: string; position: number; page?: number; paper?: string; chapter: string; code: string; section?: string }
export interface Identity { brand: string; grade: number; middle: boolean; term: number; volume: number | null }
export interface Edition { code: string; courseKey: string; label: string; name: string; id: Identity | null; units: Unit[]; workbook: boolean; revision: string; curriculum: string; skipped: number }

/** `(1)` and `I`, spaces and dots differ between the lists; the words do not. */
export const plain = (s: string): string => s.normalize("NFKC").replace(/\bIII\b/g, "(3)").replace(/\bII\b/g, "(2)").replace(/\bI\b/g, "(1)").replace(/[\s.,·~]/g, "").toLowerCase();

const identity = (brand: string, middle: boolean, grade: number, term: number, volume: number | null): Identity => ({ brand: brand.replace(/\s/g, ""), middle, grade: grade > 6 ? grade - 6 : grade, term, volume });
/** The LMS's own name of a course or workbook. */
export function fromName(name: string): Identity | null {
  const m = /(초|중)\s*(\d)-(\d)/.exec(name), b = /가우스플러스|가우스|다빈치|오일러|파스칼/.exec(name.replace(/가우스 플러스/g, "가우스플러스"));
  if (!m || !b) return null;
  const v = /(\d)권/.exec(name) ?? /플러스 (\d)/.exec(name);
  return identity(b[0], m[1] === "중", Number(m[2]), Number(m[3]), v ? Number(v[1]) : null);
}

export class Books {
  readonly #lms: Any[]; readonly #pinned = new Map<string, Any>();
  constructor(lms: Any = fileOf("textbook-structure-lms.json"), pinned: Any = fileOf("textbook-structure.json")) {
    this.#lms = lms.records;
    for (const r of pinned.records) if (r.cover?.code) this.#pinned.set(r.cover.code, r);
  }
  ofCourse(c: Course): Edition | null {
    const r = this.#lms.find((x) => x.courseKeys.includes(c.courseKey));
    return r ? this.#edition(r, c) : null;
  }
  /** The book of a section paper, also when the pupil is no longer registered for it; no two books share one. */
  ofPaper(paper: string): Edition | null {
    const r = this.#lms.find((x) => x.units.some((u: Any) => u.sections.some((s: Any) => s.paperNo === paper)));
    return r ? this.#edition(r, { courseKey: String(r.courseKeys[0] ?? ""), name: this.#pinned.get(r.bookCode)?.book ?? r.bookCode }) : null;
  }
  #edition(r: Any, c: Course): Edition {
    const p = this.#pinned.get(r.bookCode), units: Unit[] = [];
    let position = 0, skipped = 0;
    const large = new Map<string, string>(), used = new Set<string>();
    const add = (u: Omit<Unit, "position">): void => {
      if (used.has(u.key)) { skipped++; return; }
      used.add(u.key); units.push({ ...u, position: ++position });
    };
    const last = new Map<string, number>();
    r.units.forEach((u: Any, i: number) => last.set(u.major.code, i));
    r.units.forEach((u: Any, i: number) => {
      const chapter = String(u.major.code), own = u.minor ?? u.middle, chapterKey = `${r.bookCode}|${u.bunitKey}`;
      if (!large.has(chapter)) {
        const page = own ? undefined : p?.units?.find((x: Any) => x.codes?.lms?.code === chapter)?.page;
        large.set(chapter, chapterKey);
        add({ key: chapterKey, parent: "", level: "large", title: u.major.title, no: String(u.major.no), chapter, code: chapter, ...(page ? { page } : {}) });
      }
      const key = own ? `${r.bookCode}|${u.sunitKey}` : large.get(chapter)!, code = own ? own.code : chapter;
      if (own) {
        const page = p?.units?.find((x: Any) => x.codes?.lms?.code === own.code)?.page;
        add({ key, parent: large.get(chapter)!, level: u.minor ? "small" : "middle", title: own.title, no: String(own.no), chapter, code, ...(page ? { page } : {}) });
      }
      for (const s of u.sections) {
        if (s.status === "management") continue;
        // The list of steps is a pattern of the course: a step nobody has a paper of may not be printed in this unit.
        if (s.status === "no_paper_seen" || (s.name === "대단원총괄평가" && last.get(chapter) !== i)) { skipped++; continue; }
        add({ key: `${key}|${s.order}`, parent: key, level: "section", title: s.name, no: String(s.order), chapter, code, section: s.name, ...(s.paperNo ? { paper: s.paperNo } : {}) });
      }
    });
    const i = p?.identity;
    return {
      code: r.bookCode, courseKey: c.courseKey, label: c.name, name: p?.book ?? c.name.replace(/ v\d+$/, ""), units, workbook: false, skipped,
      id: i ? identity(i.brand, i.schoolLevel === "middle", i.grade, i.term, i.volume) : fromName(c.name),
      revision: /v\d+$/.exec(c.name)?.[0] ?? "", curriculum: /\d+개정/.exec(c.name)?.[0] ?? "",
    };
  }
}

const clean = (p: Record<string, unknown>): Record<string, unknown> => Object.fromEntries(Object.entries(p).filter(([, v]) => v !== undefined && v !== null && v !== ""));
export const act = (action_type: string, parameters: Record<string, unknown>): StoreAction => ({ action_type, parameters: clean(parameters) });
export const bookKey = (e: Edition): string => steadyKey("b", e.id ? JSON.stringify(e.id) : e.label);
type Has = (type: string, key: string) => boolean;
/** The book, its edition and its units, each after its parent, and only what the store lacks: a reading broken off is completed by the next. */
export function bookActions(e: Edition, has: Has): StoreAction[] {
  const book = bookKey(e), out: StoreAction[] = [], done = new Set<string>();
  if (!has("book", book)) out.push(act("record_book", { this: ref("book", book), title: e.name, series: e.id?.brand, grade: e.id ? `${e.id.middle ? "M" : "E"}${e.id.grade}` : undefined, term: e.id?.term, volume: e.id?.volume, curriculum: e.curriculum }));
  if (!has("book_edition", e.code)) out.push(act("record_edition", { this: ref("book_edition", e.code), book: ref("book", book), label: e.label, course_key: e.courseKey, revision: e.revision }));
  const by = new Map(e.units.map((u) => [u.key, u]));
  const add = (u: Unit): void => {
    if (done.has(u.key)) return;
    done.add(u.key);
    const parent = by.get(u.parent);
    if (parent) add(parent);
    if (!has("book_unit", u.key)) out.push(act("record_unit", { this: ref("book_unit", u.key), edition: ref("book_edition", e.code), parent: u.parent ? ref("book_unit", u.parent) : undefined, level: u.level, title: u.title, printed_no: u.no, position: u.position, page: u.page, paper_no: u.paper }));
  };
  e.units.forEach(add);
  return out;
}
/** The engine takes 64 actions at once. Their order stays, so what is named is always there before. */
export const inBatches = (actions: readonly StoreAction[], size = 64): StoreAction[][] =>
  Array.from({ length: Math.ceil(actions.length / size) }, (_, i) => actions.slice(i * size, (i + 1) * size));
