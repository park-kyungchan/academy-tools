/**
 * The jobs of the invented class: draws a job by its own `derive` and `view`, and carries a press through its whole life in the page itself,
 * by itself or step by step. It repeats the refusals of the service that the page must show; nothing goes anywhere.
 */
import { canonical } from "../../contract/canonical.ts";
import { numberMissing } from "../../contract/effect/rules.ts";
import { EXAM, ITEMS, ITEM_TYPES, PUPIL_LIST, PUPILS, TEACHER, TODAY, UNITS, itemKey } from "../../contract/invented/class.ts";
import { effectKey, leftKey, stuckKey } from "../../contract/keys.ts";
import { besideOf, type JobKind } from "../../contract/job/kind.ts";
import { bytesIn } from "../../contract/bounds.ts";
import { BOUNDS } from "../../contract/messages/api.ts";
import type { Board, EffectLine, JobAnswer, PressAnswer, ServerEvent } from "../../contract/messages/api.ts";
import type { Press } from "../../contract/messages/press.ts";
import type { BoardRow } from "../../contract/schema/functions.ts";
import type { EffectKind } from "../../contract/vocabulary.ts";
import { REPORT_NO, REPORT_WARNINGS, reportForm, reportPage, type Total } from "../../contract/invented/report.ts";
import type { JobAsk } from "./port.ts";

export type Beside = Pick<Board, "strays" | "aside" | "gates" | "restores" | "rules_stopped" | "results" | "proposals" | "effects" | "days" | "left_out" | "records_open" | "day_reasons" | "class_notices" | "unfinished" | "decisions_due">;
export const nothingBeside = (): Beside => ({ strays: [], aside: [], gates: [], restores: [], rules_stopped: [], results: [], proposals: [], effects: [], days: [], left_out: [], class_notices: [], unfinished: [], decisions_due: 0 });
/** Looks like the digest of the service and is none: the page has no such tool and never needs one. */
export const madeUpDigest = (x: unknown): string => { let a = 0x811c9dc5, out = ""; const t = canonical(x); for (let i = 0; out.length < 64; i++) { for (let j = 0; j < t.length; j++) a = Math.imul(a ^ (t.charCodeAt(j) + i), 0x01000193) >>> 0; out += a.toString(16).padStart(8, "0"); } return out.slice(0, 64); };
const OPEN: readonly string[] = ["queued", "waiting", "sending", "uncertain"];
type Event = ServerEvent extends infer E ? (E extends unknown ? Omit<E, "seq"> : never) : never;
export interface Tells { event: (e: Event) => void; rows: (put: BoardRow[], gone: BoardRow[]) => void; revision: () => string; day: string; now: () => string }

export class InventedJobs {
  readonly beside = nothingBeside();
  readonly lines = new Map<string, EffectLine>();
  /** After a restore, while it is being compared, no press is taken. */
  store: Board["store"] = "here";
  /** `by itself`: a press goes on to its end alone, each step after so many milliseconds. 0: a test walks it by `step`. */
  pace = 0;
  /** The next drafts say `reading` first; the event `job` follows when `tell` is called. */
  reading = false;
  /** What another hand changed on the other side, by pupil. */
  readonly there = new Map<string, string>();
  /** Optional hook called after an effect step updates its state. */
  onStep?: (line: EffectLine) => void;
  readonly #kinds: Map<string, JobKind>;
  readonly #asked: { kind: string; input: Record<string, unknown> }[] = [];

  constructor(kinds: readonly JobKind[], readonly on: Tells) { this.#kinds = new Map(kinds.map((k) => [k.id as string, k])); }
  has(kind: string): boolean { return this.#kinds.has(kind); }
  open(kind: EffectKind, state: "locked" | "first" | "open" = "open", subject = ""): void {
    this.beside.gates = [...this.beside.gates.filter((g) => g.kind !== kind), { kind, revision: this.on.revision(), state, subject, confirmed: 0 }];
    this.tellBeside();
  }
  tellBeside(): void { this.beside.effects = [...this.lines.values()].filter((l) => OPEN.includes(l.state) && /^(class|teacher):/.test(l.subject)); this.on.event({ is: "beside", ...structuredClone(this.beside) }); }

  readonly #reports = new Map<string, Record<string, string>>();
  readonly #messages = new Set<string>();
  #reportFacts(kind: string, input: Record<string, unknown>, edits: Record<string, unknown>): Record<string, unknown> | undefined {
    if (kind !== "study_report" && kind !== "alimtalk") return undefined;
    const student = String(input["student"] ?? ""), day = String(input["day"] ?? ""), key = `${student}|${day}`;
    const lms = PUPIL_LIST.find((p) => p.key === student)?.lms ?? String(input["lms"] ?? "");
    const saved = { progress: "Prime factors, step 2", attendance: "Y" };
    const made = this.#reports.get(key);
    const row = { records: [{ lessonDate: day, recordStatus: "observed", reportState: made ? "created" : "not_created", ...(made ? { reportSeq: REPORT_NO, teacherKey: "900000009001", recordKey: "900000005001", membershipKey: "900000006001" } : {}), fields: Object.entries(saved).map(([field, value]) => ({ field, value })) }] };
    if (kind === "study_report") {
      const total = edits["total"] as Total | undefined, words = (edits["words"] as Record<string, string> | undefined) ?? {};
      const plan = total ? { form: reportForm(lms, saved, total, words, day), warnings: REPORT_WARNINGS } : null;
      return { row, plan };
    }
    if (!made) return this.#messages.has(key) ? { plan: { refused: "alimtalk_already_sent" } } : undefined;
    if (this.#messages.has(key)) return { row, page: { text: reportPage(made) }, plan: { refused: "alimtalk_already_sent" } };
    return { row, page: { text: reportPage(made) }, plan: { planSha256: "a".repeat(64) } };
  }
  #reportSettled(line: EffectLine): void {
    const key = `${line.subject}|${line.day}`;
    if (line.kind === "study_report") { try { const c = JSON.parse(this.#contents.get(line.effect) ?? "{}") as { form?: Record<string, string> }; if (c.form) this.#reports.set(key, c.form); } catch { /* ignore */ } }
    if (line.kind === "alimtalk") this.#messages.add(key);
  }
  draw(kind: string, a: JobAsk, extra?: { input?: Record<string, unknown>; facts?: Record<string, unknown>; saw?: Record<string, string> }): JobAnswer {
    // What only the service knows of a pupil, such as the number on the LMS, comes from the job's own example.
    const k = this.#kinds.get(kind)!, nonPupil = kind === "print" && /^(class|teacher):/.test(String(a.input["subject"] ?? "")), baseInput = nonPupil ? { day: this.on.day } : (k.fixtures.ok.input as object);
    const input = k.input.parse(extra?.input ?? { ...baseInput, ...a.input }) as Record<string, unknown>, there = this.there.get(String(input["student"] ?? "")), ownFacts = this.#reportFacts(kind, input, a.edits), cismExtra = kind === "cism" && !extra?.facts ? this.#cismFacts(input) : undefined, rawFacts = { ...(extra?.input ? {} : (k.fixtures.ok.facts as object)), ...(there === undefined ? {} : { there }), ...(ownFacts ?? {}), ...(cismExtra?.facts ?? {}), ...(extra?.facts ?? {}) }, facts = k.facts.parse(kind === "print" ? this.printFacts(input, rawFacts) : rawFacts);
    if (this.reading) { this.#asked.push({ kind, input: a.input }); return { job: kind, view: { title: kind, pages: [{ blocks: [] }], presses: [] }, digest: "", base: "", content: {}, recipient: "", saw: extra?.saw ?? {}, code: "reading" }; }
    const d = k.derive(input, facts, k.edits.parse(a.edits)), view = k.view(d, a.size), base = d.base ? madeUpDigest(d.base) : "", digest = madeUpDigest([d.content, d.day, d.subject]), made = k.press(input, d, facts) as (Record<string, unknown> & { sees?: unknown }) | null;
    this.#drew.set(digest, kind);
    const b = besideOf(k, d, facts), code = d.stops[0] ?? b.code;
    const text = canonical(d.content).length;
    return { job: kind, view, digest, base, content: d.content as Record<string, unknown>, recipient: d.recipient, ...(code ? { code } : {}), ...(b.beside ? { beside: b.beside } : {}), ...(made ? { press: { ...made, sees: undefined, digest, base, pages_shown: view.pages.length } } : {}), saw: { ...(cismExtra?.saw ?? {}), ...(extra?.saw ?? {}) }, bytes: { content: text, request: text + 400 } };
  }
  /** The reading is there: whoever asked is told, and asks again. */
  read(): void { this.reading = false; for (const x of this.#asked.splice(0)) this.on.event({ is: "job", kind: x.kind as never, input: x.input }); }

  /** Null: this press is none of the jobs'. */
  answer(p: Press): PressAnswer | null {
    const no = (code: string, more: object = {}): PressAnswer => ({ is: "refused", tap: p.tap, code, ...more }), kept = (revisions: Record<string, string> = {}, effect?: string): PressAnswer => ({ is: "kept", tap: p.tap, again: false, seq: 0, revisions, ...(effect ? { effect } : {}) });
    const b = this.beside, line = "effect" in p ? this.lines.get(p.effect) : undefined;
    if (this.store === "restored") return no("store_restored");
    switch (p.do) {
      case "see_restore": b.restores = b.restores.filter((r) => r.key !== p.restore); this.tellBeside(); return kept();
      case "see_stray": b.strays = b.strays.filter((r) => r.key !== p.stray); this.tellBeside(); return kept();
      case "start_rule": b.rules_stopped = b.rules_stopped.filter((r) => r.rule !== p.rule); this.tellBeside(); return kept();
      case "name_first": this.open(p.kind, "first", p.subject); return kept();
      case "open_kind": { const g = b.gates.find((x) => x.kind === p.kind); if (!g?.confirmed) return no("first_not_confirmed"); this.open(p.kind); return kept(); }
      case "leave_out": {
        if (p.what === "paper") return null;
        const k = leftKey(p.what, p.object), revision = this.on.revision();
        b.left_out = [{ key: k, revision, what: p.what, object: p.object, student: p.student ?? "", on_day: p.on, in_force: p.in_force ? 1 : 0 }, ...b.left_out.filter((x) => x.key !== k)];
        this.tellBeside(); return kept({ [`left_out:${k}`]: revision });
      }
      case "keep_step": return kept();
      case "write_cism": return this.#cismWrite(p);
      case "keep_there": return this.#cismKeepThere(p);
      case "note_stuck": return kept({ [`stuck_point:${stuckKey(p.tap)}`]: this.on.revision() });
      case "ask_stuck": return kept({ [`stuck_point:${p.stuck_point}`]: this.on.revision() });
      case "close_stuck": if (p.end === "closed_by_him" && !p.reason?.trim()) return no("reason_missing"); return kept({ [`stuck_point:${p.stuck_point}`]: this.on.revision() });
      case "cancel": if (!line || !["queued", "waiting"].includes(line.state)) return no("not_allowed_here"); this.step(line.effect, { state: "cancelled", cancel_s: 0, ask: "nothing" }); return kept();
      case "still_yes": if (!line) return no("not_allowed_here"); this.step(line.effect, { ask: "nothing" }); this.#go(line.effect); return kept();
      case "his_word": if (!line) return no("not_allowed_here"); if (numberMissing(line.kind, p.happened, p.number, p.no_number)) return no("number_missing"); this.step(line.effect, { state: p.happened ? "confirmed" : "refused", code: p.happened ? "" : "nothing_was_sent", ask: "nothing" }); return kept();
      case "count_sheets": if (!line) return no("not_allowed_here"); if (line.stop_printer_first && !p.printer_stopped) return no("printer_may_still_print"); this.step(line.effect, p.sheets === line.sheets_total ? { state: "confirmed", code: "", ask: "nothing", sheets_out: p.sheets } : { state: "refused", code: "sheets_missing", sheets_out: p.sheets, ask: "nothing" }); return kept();
      case "approve_text": case "request_effect": break;
      default: return this.#answerExam(p);
    }
    if (b.restores.length > 0) return no("restore_unseen");
    if (b.strays.some((s) => s.kind === p.kind)) return no("stray_unseen");
    const gate = b.gates.find((g) => g.kind === p.kind);
    if (!gate || gate.state === "locked") return no("kind_locked");
    if (gate.state === "first" && gate.subject !== p.subject) { const f = [...this.lines.values()].findLast((l) => l.kind === p.kind && l.subject === gate.subject); return no("kind_first_only", { first: { subject: gate.subject, effect: f?.effect ?? "", day: f?.day ?? "", state: f?.state ?? "" } }); }
    const now = this.there.get(p.subject), slot = [...this.lines.values()].find((l) => l.kind === p.kind && l.subject === p.subject && l.day === p.day && OPEN.includes(l.state));
    if (now !== undefined && p.base !== madeUpDigest(now)) return { is: "question", tap: p.tap, code: "text_not_shown", now: [], choices: ["look"] };
    if (slot && p.replaces !== slot.effect) return { is: "question", tap: p.tap, code: "slot_taken", now: [{ object: `effect:${slot.effect}`, revision: "", label: slot.state, at: this.on.now(), device: "phone" }], choices: ["keep_theirs", "take_mine", "look"] };
    if (slot) this.step(slot.effect, { state: "replaced", ask: "nothing" });
    const effect = effectKey(p.tap), sheets = p.do === "request_effect" ? p.sheets_total : 0, thing = p.do === "request_effect" ? p.thing : "";
    this.lines.set(effect, this.#recordPrint(p, { effect, kind: p.kind, job: (this.#drew.get(p.digest) ?? "") as EffectLine["job"], subject: p.subject, thing, day: p.day, state: "queued", code: "", cancel_s: 0, ahead: 0, ask: "nothing", sheets_total: sheets, stop_printer_first: false, printer: "" }));
    this.#contents.set(effect, canonical(p.content));
    this.#recipients.set(effect, p.recipient);
    this.step(effect, {}); this.#go(effect);
    return kept({}, effect);
  }
  readonly #drew = new Map<string, string>();
  readonly #contents = new Map<string, string>();
  readonly #recipients = new Map<string, string>();
  readonly #confirmedPrints: { key: string; subject: string; thing: string; day: string; recipient: string; content: string; settled_at: string }[] = [];

  /** Print facts for the invented class: previous confirmed print, used printers, and `rest_of` effect line. */
  printFacts(input: Record<string, unknown>, base: Record<string, unknown>): Record<string, unknown> {
    const restId = typeof input["rest_of"] === "string" ? input["rest_of"] : "";
    const old = restId ? this.lines.get(restId) : undefined;
    const oldContent = restId ? this.#contents.get(restId) : undefined;
    // The clock of the invented class may stand still, so the order of the presses says what came after the short print.
    const order = [...this.lines.keys()], already = this.#confirmedPrints.findLast((p) => p.subject === input["subject"] && p.thing === input["thing"] && (!restId || order.indexOf(p.key) > order.indexOf(restId)));
    return {
      ...base,
      ...(this.#confirmedPrints.length ? { last_print: [this.#confirmedPrints.at(-1)!], printers_used: this.#confirmedPrints.map((p) => ({ printer: p.recipient })) } : {}),
      ...(already ? { already: [already] } : {}),
      ...(old && oldContent ? { before: { key: old.effect, revision: this.on.revision(), props: { content: oldContent, sheets_out: old.sheets_out ?? 0, state: old.state } } } : {}),
    };
  }
  /** Fills print-specific fields on a newly created EffectLine and records confirmed prints. */
  #recordPrint(p: Press, line: EffectLine): EffectLine {
    if (p.do !== "request_effect" || p.kind !== "print") return line;
    const name = typeof p.content["printer"] === "string" ? p.content["printer"] : p.recipient.replace(/^printer:/, "");
    return { ...line, printer: name };
  }

  readonly #exams = new Map<string, { revision: string; props: Record<string, unknown>; pupils: string[]; items: string[]; slots: Map<number, { revision: string; item: string; candidates: string[]; meant_to_catch: string; expected_percent: string; points: string; purpose_by: string; form: "obj" | "sbj" | "des"; difficulty: string; unit: string; item_type_label: string; outer_key: string; label: string }> }>();

  /**
   * Items for the exams, four for each of 24 numbers and more of each unit for a search: no two numbers share one, as the same item twice is
   * no exam. Choice, short answer and written ones, in this order. Made up like all the rest.
   */
  readonly #examItems = Array.from({ length: 168 }, (_, i) => {
    const t = ITEM_TYPES[(i >> 2) % 3]!, n = i < 96 ? (i >> 2) + 1 : 1 + (((i - 96) >> 1) % 24);
    return { key: `90000001${String(i + 100)}`, label: `ZZ item ${i + 101}`, type: t.key, unit: t.unit, difficulty: (i % 4) + 1, form: (n <= 14 ? "obj" : n <= 20 ? "sbj" : "des") as "obj" | "sbj" | "des" };
  });
  #examItem(key: string | undefined) { const own = this.#examItems.find((x) => x.key === key), old = own ? undefined : ITEMS.find((x) => x.key === key); return own ?? (old && { ...old, form: (old.written ? "des" : "obj") as "obj" | "sbj" | "des" }); }
  /** What the cache of the learning system would answer: items of a unit, or of the types of others; never those that are asked about. */
  #examSearch(s: { want?: { by?: string; unit?: string; items?: string[] }; count?: number }): unknown {
    const types = new Set((s.want?.items ?? []).map((k) => this.#examItem(k)?.type));
    const hits = this.#examItems.slice(96).filter((x) => (s.want?.by === "unit" ? x.unit.split("|")[1] === s.want.unit : types.has(x.type) && !s.want?.items?.includes(x.key))).slice(0, s.count ?? 50);
    return { items: hits.map((x) => ({ key: x.key, label: x.label, type: x.type, difficulty: String(x.difficulty), form: x.form })), missing: { types: [] } };
  }

  readonly #examEnds = new Set<string>();
  /** What came of a print or a making is told by the paper itself, once. */
  #endExams(): void {
    for (const l of this.lines.values()) {
      const ex = this.#exams.get(l.thing);
      if (!ex || l.state !== "confirmed" || !["print", "exam_paper"].includes(l.kind) || this.#examEnds.has(l.effect)) continue;
      this.#examEnds.add(l.effect); ex.revision = this.on.revision();
      const pool = l.kind === "exam_paper" && (JSON.parse(this.#contents.get(l.effect) ?? "{}") as { as?: string }).as === "pool";
      ex.props = { ...ex.props, ...(l.kind === "print" ? { state: "printed", was_printed: true } : { state: "on_lms", [pool ? "lms_pool_no" : "lms_paper_no"]: pool ? "950000000009" : "950000000001" }) };
    }
  }

  #ensureExams(): void {
    if (this.#exams.size > 0) { this.#endExams(); return; }
    const slots = new Map<number, { revision: string; item: string; candidates: string[]; meant_to_catch: string; expected_percent: string; points: string; purpose_by: string; form: "obj" | "sbj" | "des"; difficulty: string; unit: string; item_type_label: string; outer_key: string; label: string }>();
    for (let n = 1; n <= 24; n++) {
      const form: "obj" | "sbj" | "des" = n <= 14 ? "obj" : n <= 20 ? "sbj" : "des";
      const cands = this.#examItems.slice((n - 1) * 4, n * 4).map((x) => x.key);
      const it = this.#examItem(cands[0])!;
      const t = ITEM_TYPES.find((x) => x.key === it.type);
      const pts = n <= 20 ? "4" : "5";
      slots.set(n, {
        revision: `ex-s-${n}-0`,
        item: it.key,
        candidates: cands,
        meant_to_catch: `Checks ${t?.label ?? "concept"}`,
        expected_percent: n === 24 ? "" : String(50 + ((n * 5) % 40)),
        points: pts,
        purpose_by: n === 24 ? "" : "code",
        form,
        difficulty: String(it.difficulty),
        unit: it.unit,
        item_type_label: t?.label ?? "",
        outer_key: `9000000006${it.key.slice(-3)}`,
        label: it.label,
      });
    }
    this.#exams.set(EXAM, {
      revision: "ex-p-0",
      props: { title: "Winter review M1", state: "draft", kind: "exam", grade: "M1", made_on: TODAY },
      pupils: [PUPILS.vega.key, PUPILS.rigel.key, PUPILS.mira.key],
      items: [],
      slots,
    });
  }

  /** Facts and revisions for `exam_paper` on the invented class without a service. */
  examFacts(kind: string, ask: JobAsk): { facts: Record<string, unknown>; saw: Record<string, string> } | undefined {
    if (kind !== "exam_paper") return undefined;
    this.#ensureExams();
    const paperKey = typeof ask.input["paper"] === "string" ? ask.input["paper"] : EXAM;
    const ex = this.#exams.get(paperKey);
    const saw: Record<string, string> = { [`paper:${paperKey}`]: ex?.revision ?? "" };
    const slotList = ex ? [...ex.slots.entries()].sort(([a], [b]) => a - b).map(([number, s]) => {
      saw[`exam_slot:${paperKey}|${number}`] = s.revision;
      return {
        key: `${paperKey}|${number}`, revision: s.revision, number, item: s.item, outer_key: s.outer_key, label: s.label,
        difficulty: s.difficulty, written: s.form === "des" ? 1 : 0, meant_to_catch: s.meant_to_catch,
        expected_percent: s.expected_percent, points: s.points, candidates: JSON.stringify(s.candidates),
        unit: s.unit, form: s.form, item_type_label: s.item_type_label, purpose_by: s.purpose_by,
      };
    }) : [];
    const named = new Set(slotList.flatMap((x) => [x.item, ...(JSON.parse(x.candidates) as string[])]));
    const candidateItems = [...this.#examItems, ...ITEMS.map((x) => ({ ...x, form: (x.written ? "des" : "obj") as "obj" | "sbj" | "des" }))].filter((it) => named.has(it.key)).map((it) => ({
      key: it.key, label: it.label, unit: it.unit, item_type: it.type,
      item_type_label: ITEM_TYPES.find((t) => t.key === it.type)?.label ?? "",
      difficulty: String(it.difficulty), form: it.form, outer_key: `9000000006${it.key.slice(-3)}`,
    }));
    const openExams = [...this.#exams.entries()].map(([key, v]) => ({
      key, revision: v.revision, title: String(v.props["title"] ?? ""), grade: String(v.props["grade"] ?? ""),
      student: typeof v.props["student"] === "string" ? v.props["student"] : "", state: String(v.props["state"] ?? "draft"),
      made_on: String(v.props["made_on"] ?? TODAY), pupils: v.pupils.length, marked: 0,
      lms_paper_no: String(v.props["lms_paper_no"] ?? ""), lms_pool_no: String(v.props["lms_pool_no"] ?? ""),
    }));
    const gradePupils = PUPIL_LIST.map((p) => ({ student: p.key, name: p.name, lms: p.lms, edition: "ZZ01" }));
    const examPupils = (ex?.pupils ?? []).map((pk) => {
      const p = PUPIL_LIST.find((x) => x.key === pk);
      return { student: pk, name: p?.name ?? pk, sittings: 0, left_out: 0 };
    });
    const metItems = [{ item: this.#examItems[9]!.key, student: PUPILS.rigel.key, day: "2026-12-14", where: "sitting" }, { item: itemKey(1), student: PUPILS.vega.key, day: TODAY, where: "sitting" }];
    const firstTries = [
      { student: PUPILS.vega.key, unit: "ZZ01|11", items: 10, wrong: 2 },
      { student: PUPILS.rigel.key, unit: "ZZ01|12", items: 8, wrong: 3 },
      { student: PUPILS.mira.key, unit: "ZZ01|11", items: 12, wrong: 4 },
      { student: PUPILS.mira.key, unit: "ZZ01|21", items: 10, wrong: 3 },
    ];
    const roster = { students: [{ studentKey: PUPILS.vega.lms, studentName: PUPILS.vega.name, gradeNo: "7", clsNo: "1" }, { studentKey: PUPILS.mira.lms, studentName: PUPILS.mira.name, gradeNo: "7", clsNo: "1" }] };
    return {
      facts: {
        paper: ex ? { key: paperKey, revision: ex.revision, props: ex.props } : null,
        slots: slotList,
        exam_pupils: examPupils,
        exams_open: openExams,
        students: PUPIL_LIST.map((p) => ({ key: p.key, name: p.name, slug: p.key, student_id: p.lms, status: "active" })),
        grade_pupils: gradePupils,
        last_exam: [],
        exam_marks: [],
        book_units: UNITS.map((u, idx) => ({ key: u.key, parent: u.parent, level: u.level, title: u.title, printed_no: u.no, position: idx + 1, page: 0, paper_no: "" })),
        candidate_items: candidateItems,
        item_types: ITEM_TYPES.map((t) => ({ key: t.key, label: t.label, unit: t.unit })),
        met_items: metItems,
        first_tries: firstTries,
        open_effects: [...this.lines.values()].filter((l) => OPEN.includes(l.state)).map((l) => ({ key: l.effect, kind: l.kind, subject: l.subject, thing: l.thing, state: l.state })),
        print_check: ex?.props["was_printed"] ? 1 : 0,
        roster,
        ...(ask.edits["search"] ? { search_result: this.#examSearch(ask.edits["search"] as Parameters<InventedJobs["examFacts"]>[1]["edits"]) } : {}),
      },
      saw,
    };
  }

  #answerExam(p: Press): PressAnswer | null {
    if (p.do !== "begin_exam" && p.do !== "set_exam_slot" && p.do !== "choose_exam_items") return null;
    this.#ensureExams();
    const no = (code: string): PressAnswer => ({ is: "refused", tap: p.tap, code });
    const kept = (revisions: Record<string, string>): PressAnswer => ({ is: "kept", tap: p.tap, again: false, seq: 0, revisions });
    if (p.do === "begin_exam") {
      if (Boolean(p.grade) === Boolean(p.student)) return no("exam_for_whom");
      const rev = this.on.revision();
      this.#exams.set(p.paper, {
        revision: rev,
        props: { title: p.title, state: "draft", kind: "exam", ...(p.grade ? { grade: p.grade } : {}), ...(p.student ? { student: p.student } : {}), made_on: p.on },
        pupils: p.pupils.length ? [...p.pupils] : p.student ? [p.student] : [],
        items: [],
        slots: new Map(),
      });
      return kept({ [`paper:${p.paper}`]: rev });
    }
    const ex = this.#exams.get(p.paper);
    if (!ex) return no("paper_missing");
    if (ex.props["lms_paper_no"] || ex.props["lms_pool_no"] || ex.props["clinic_attempt"]) return no("paper_made_already");
    if ([...this.lines.values()].some((l) => l.kind === "exam_paper" && l.thing === p.paper && OPEN.includes(l.state))) return no("paper_made_already");
    if (p.do === "set_exam_slot") {
      if (!["draft", "chosen", "printed"].includes(String(ex.props["state"]))) return no("not_an_exam_draft");
      const prev = ex.slots.get(p.number);
      const rev = this.on.revision(), pRev = this.on.revision();
      const it = this.#examItem(p.item);
      const t = it ? ITEM_TYPES.find((x) => x.key === it.type) : undefined;
      ex.slots.set(p.number, {
        revision: rev,
        item: p.item ?? prev?.item ?? "",
        candidates: p.candidates.length ? [...p.candidates] : prev?.candidates ?? [],
        meant_to_catch: p.meant_to_catch ?? prev?.meant_to_catch ?? "",
        expected_percent: p.expected_percent !== undefined ? String(p.expected_percent) : prev?.expected_percent ?? "",
        points: p.points ?? prev?.points ?? "",
        purpose_by: p.purpose_by ?? prev?.purpose_by ?? "nobody",
        form: it?.form ?? prev?.form ?? "obj",
        difficulty: it ? String(it.difficulty) : prev?.difficulty ?? "",
        unit: it?.unit ?? prev?.unit ?? "",
        item_type_label: t?.label ?? prev?.item_type_label ?? "",
        outer_key: it ? `9000000006${it.key.slice(-3)}` : prev?.outer_key ?? "",
        label: it?.label ?? prev?.label ?? "",
      });
      ex.props = { ...ex.props, state: "draft" };
      ex.revision = pRev;
      return kept({ [`paper:${p.paper}`]: pRev, [`exam_slot:${p.paper}|${p.number}`]: rev });
    }
    if (ex.props["state"] !== "draft") return no("not_an_exam_draft");
    if (p.items.length === 0) return no("exam_empty");
    const ordered = [...ex.slots.entries()].sort(([a], [b]) => a - b);
    if (ordered.length !== p.items.length || ordered.some(([, s], i) => s.item !== p.items[i])) return no("exam_items_differ");
    if (ordered.some(([, s]) => !s.item || !s.meant_to_catch || s.expected_percent === "")) return no("purpose_missing");
    const pRev = this.on.revision();
    ex.items = [...p.items];
    ex.props = { ...ex.props, state: "chosen" };
    ex.revision = pRev;
    return kept({ [`paper:${p.paper}`]: pRev });
  }

  /** In-memory `cism_week` drafts and saved records kept by the invented class. */
  readonly #cismWeeks = new Map<string, { revision: string; state: string; fields: { field: string; before: string; proposal: string; text: string; evidence: string[] }[] }>();
  readonly #cismRecords = new Map<string, { student: string; name: string; lms: string; weekdays: string; lesson_on: string; state: string; attendance: string; progress: string; homework: string; lesson_memo: string }[]>();

  #cismFacts(input: Record<string, unknown>): { facts: Record<string, unknown>; saw: Record<string, string> } {
    const teacher = typeof input["teacher"] === "string" ? input["teacher"] : TEACHER;
    const week = typeof input["week"] === "string" ? input["week"] : this.on.day;
    const key = `${teacher}|${week}`;
    const stored = this.#cismWeeks.get(key) ?? { revision: this.#cismInitRev(key), state: "draft", fields: [] };
    if (!this.#cismWeeks.has(key)) this.#cismWeeks.set(key, stored);
    const names = ["i_1", "i_2", "s_1", "s_2", "s_3", "s_4", "m_1", "m_2"];
    const labels: Record<string, string> = { i_1: "I-1 Class pace", i_2: "I-2 Homework", s_1: "S-1 Vega", s_2: "S-2 Rigel", s_3: "S-3 Mira", s_4: "S-4 Altair", m_1: "M-1 Next week", m_2: "M-2 Note" };
    const r = (n: string): string => n.padStart(64, "a");
    const live = { weekReport: { fields: [
      ...names.map((n, i) => ({ fieldRef: r(String(i + 1)), kind: "narrative", label: labels[n], value: "", studentName: null, groupName: null, source: { fieldName: n } })),
      { fieldRef: r("101"), kind: "class_mode", label: "Class mood", value: "0", studentName: null, groupName: "Part 1", source: { fieldName: "class_mode", studentKey: PUPILS.vega.lms, membershipKey: "900000001001", groupKey: "1" } },
      { fieldRef: r("102"), kind: "think_note", label: "Notebook score", value: "", studentName: PUPILS.vega.name, groupName: "Part 1", source: { fieldName: "think_note", studentKey: PUPILS.vega.lms, membershipKey: "900000001001", groupKey: "1" } },
      { fieldRef: r("103"), kind: "week_test", label: "Weekly test", value: "85", studentName: PUPILS.rigel.name, groupName: "Part 1", source: { fieldName: "week_test", studentKey: PUPILS.rigel.lms, membershipKey: "900000001003", groupKey: "1" } },
    ] } };
    const previous = { weekReport: { fields: [
      ...names.map((n, i) => ({ fieldRef: r(String(i + 20)), kind: "narrative", label: labels[n], value: n === "s_1" ? "Vega 베가: Prime factors intro" : "", studentName: null, groupName: null, source: { fieldName: n } })),
      { fieldRef: r("201"), kind: "class_mode", label: "Class mood", value: "2", studentName: null, groupName: "Part 1", source: { fieldName: "class_mode", studentKey: PUPILS.vega.lms, membershipKey: "900000001001", groupKey: "1" } },
      { fieldRef: r("202"), kind: "think_note", label: "Notebook score", value: "90", studentName: PUPILS.vega.name, groupName: "Part 1", source: { fieldName: "think_note", studentKey: PUPILS.vega.lms, membershipKey: "900000001001", groupKey: "1" } },
      { fieldRef: r("203"), kind: "week_test", label: "Weekly test", value: "75", studentName: PUPILS.rigel.name, groupName: "Part 1", source: { fieldName: "week_test", studentKey: PUPILS.rigel.lms, membershipKey: "900000001003", groupKey: "1" } },
    ] } };
    const defaultRecords = [
      { student: PUPILS.vega.key, name: PUPILS.vega.name, lms: PUPILS.vega.lms, weekdays: JSON.stringify(["mon", "wed"]), lesson_on: week, state: "on_lms", attendance: "Y", progress: "- Prime factors step 1 done\n- Common divisors started", homework: "- Step 2", lesson_memo: "- Focused well today" },
      { student: PUPILS.mira.key, name: PUPILS.mira.name, lms: PUPILS.mira.lms, weekdays: JSON.stringify(["mon", "wed"]), lesson_on: week, state: "on_lms", attendance: "Y", progress: "- Linear equations practice", homework: "", lesson_memo: "" },
      { student: PUPILS.rigel.key, name: PUPILS.rigel.name, lms: PUPILS.rigel.lms, weekdays: JSON.stringify(["mon", "wed"]), lesson_on: "", state: "", attendance: "", progress: "", homework: "", lesson_memo: "" },
    ];
    const records = this.#cismRecords.get(week) ?? defaultRecords;
    return { facts: { week: { key, revision: stored.revision, props: { state: stored.state, fields: stored.fields } }, records, live, previous }, saw: { [`cism_week:${key}`]: stored.revision } };
  }
  #cismInitRev(key: string): string { return `cism-${madeUpDigest(key).slice(0, 8)}`; }
  #cismWrite(p: Extract<Press, { do: "write_cism" }>): PressAnswer {
    const key = `${TEACHER}|${p.week}`, obj = `cism_week:${key}`, cur = this.#cismWeeks.get(key);
    const curRev = cur?.revision ?? this.#cismInitRev(key), seen = p.saw[obj];
    if (seen !== undefined && seen !== curRev && !(seen === "" && cur === undefined)) {
      return { is: "question", tap: p.tap, code: "changed_since", now: [{ object: obj, revision: curRev, label: cur?.state ?? "draft", at: this.on.now(), device: "phone" }], choices: ["keep_theirs", "take_mine", "look"] };
    }
    if (bytesIn(canonical(p.fields)) > BOUNDS.week) return { is: "refused", tap: p.tap, code: "content_too_long" };
    const revision = this.on.revision();
    this.#cismWeeks.set(key, { revision, state: "draft", fields: structuredClone(p.fields) });
    return { is: "kept", tap: p.tap, again: false, seq: 0, revisions: { [obj]: revision } };
  }
  #cismKeepThere(p: Extract<Press, { do: "keep_there" }>): PressAnswer {
    const revision = this.on.revision();
    if (p.what === "cism_week") {
      const cur = this.#cismWeeks.get(p.object);
      this.#cismWeeks.set(p.object, { revision, state: "on_lms", fields: cur?.fields ?? [] });
      this.beside.unfinished = this.beside.unfinished.filter((u) => !(u.what === "week" && u.object === p.object));
      this.tellBeside();
      return { is: "kept", tap: p.tap, again: false, seq: 0, revisions: { [`cism_week:${p.object}`]: revision } };
    }
    const [student, day] = p.object.split("|");
    if (student && day) {
      const existing = this.#cismRecords.get(day) ?? [];
      const rest = existing.filter((x) => !(x.student === student && (x.lesson_on === "" || x.lesson_on === day)));
      const found = Object.values(PUPILS).find((x) => x.key === student);
      rest.push({ student, name: found?.name ?? student, lms: found?.lms ?? "", weekdays: JSON.stringify(["mon", "wed"]), lesson_on: day, state: "on_lms", attendance: "Y", progress: "- Read from LMS", homework: "", lesson_memo: "" });
      this.#cismRecords.set(day, rest);
    }
    return { is: "kept", tap: p.tap, again: false, seq: 0, revisions: { [`lesson_record:${p.object}`]: revision } };
  }

  /** One step of an effect, told as the service tells it. */
  step(effect: string, to: Partial<EffectLine>): void {
    const line = { ...this.lines.get(effect)!, ...to };
    if (line.state === "refused") line.his = this.#contents.get(effect) ?? "";
    this.lines.set(effect, line);
    if (line.state === "confirmed" && line.kind === "exam_paper" && this.#exams.has(line.thing)) { const ex = this.#exams.get(line.thing)!, isPool = (this.#contents.get(effect) ?? "").includes('"as":"pool"'); ex.props = { ...ex.props, state: "on_lms", ...(isPool ? { lms_pool_no: "950000000009" } : { lms_paper_no: "950000000001" }) }; ex.revision = this.on.revision(); }
    if (line.kind === "cism" && line.state === "confirmed") {
      const key = `${line.subject.replace(/^teacher:/, "")}|${line.day}`, cur = this.#cismWeeks.get(key);
      if (cur) this.#cismWeeks.set(key, { ...cur, revision: this.on.revision(), state: "on_lms" });
      this.beside.unfinished = this.beside.unfinished.filter((u) => !(u.what === "week" && u.object === key));
      this.tellBeside();
    }
    this.on.event({ is: "effect", line: structuredClone(line) });
    const row: BoardRow = { part: "effect", student: line.subject, key: effect, revision: this.on.revision(), about: line.thing, label: line.code, state: line.state, kind: line.kind, day: line.day, n: line.sheets_total, text: "", early: 0, copied: 0, was: "" };
    this.on.rows([row], []);
    if (line.state === "confirmed" && line.kind === "print") this.#confirmedPrints.push({ key: line.effect, subject: line.subject, thing: line.thing, day: line.day, recipient: this.#recipients.get(line.effect) ?? `printer:${line.printer}`, content: this.#contents.get(line.effect) ?? "{}", settled_at: this.on.now() });
    const g = this.beside.gates.find((x) => x.kind === line.kind);
    if (line.state === "confirmed") this.#reportSettled(line);
    if (line.state === "confirmed" && g?.state === "first") { g.confirmed = 1; this.tellBeside(); }
    this.onStep?.(line);
  }
  #go(effect: string): void {
    if (!this.pace) return;
    const later = (n: number, f: () => void): void => { setTimeout(() => { if (OPEN.includes(this.lines.get(effect)?.state ?? "")) f(); }, this.pace * n); };
    later(1, () => this.step(effect, { state: "sending" }));
    for (const n of [1, 2, 3]) later(1 + n * 0.5, () => this.on.event({ is: "progress", job: effect, word: "sending", n, of: 3 }));
    later(3, () => this.step(effect, { state: "confirmed" }));
  }
}
