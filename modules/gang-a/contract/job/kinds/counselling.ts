/** A counselling from the form to the result. He enters it in the counselling app by hand and ticks it here; nothing writes there (R65 to R68, R84). */
import { z } from "zod";
import { BYTES, bytesIn, within } from "../../bounds.ts";
import { PUPILS } from "../../invented/class.ts";
import { recordKey } from "../../keys.ts";
import { addDays } from "../../rules.ts";
import { job, type Fixture } from "../kind.ts";
import { objectOf, show, text } from "../parts.ts";

const talkFact = z.object({
  what: z.enum(["lesson", "result", "homework", "stuck", "talk", "promise", "left", "form", "purpose"]),
  key: z.string(),
  day: z.string(),
  text: z.string(),
  read_on: z.string().optional().default(""),
  talk_on: z.string().optional().default(""),
});
export type TalkFact = z.infer<typeof talkFact>;

const input = z.object({ student: z.string().min(1), day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) });
const facts = z.object({
  talk: objectOf({
    status: z.enum(["prepared", "held", "closed"]),
    purpose: z.string().optional(),
    form: z.string().optional(),
    result: z.string().optional(),
    entered_on: z.string().optional(),
  }),
  facts: z.array(talkFact).default([]),
});
const edits = z.object({
  text: within(BYTES.talk, 0).optional(),
  purpose: within(BYTES.purpose, 0).optional(),
  form: within(BYTES.talk, 0).optional(),
  result: within(BYTES.talk, 0).optional(),
  promise_text: within(BYTES.reminder, 0).optional(),
  promise_due: z.string().max(20).optional(),
});
export type Input = z.infer<typeof input>;
export type Facts = z.infer<typeof facts>;
export type Edits = z.infer<typeof edits>;

export interface TalkBackgroundItem { key: string; day: string; kind: "talk" | "stuck"; text: string }
export interface TalkLessonItem { key: string; day: string; text: string }
export interface TalkResultItem { key: string; day: string; dayUnknown: boolean; label: string; fraction: string; ungraded: boolean }
export interface TalkHomeworkItem { key: string; day: string; text: string; excused: boolean }
export interface TalkReminderItem { key: string; day: string; text: string; /** A promise of the talk of this very day: correcting it puts the new one in its place. */ here?: boolean }
export interface TalkBeside {
  leftOver: TalkReminderItem[];
  promises: TalkReminderItem[];
  parts: {
    purpose: string;
    background: TalkBackgroundItem[];
    lessons: TalkLessonItem[];
    results: TalkResultItem[];
    homework: TalkHomeworkItem[];
    points: string[];
  };
  storedPurpose: string;
  storedForm: string;
  storedResult: string;
}

export interface Content {
  step: "prepare" | "result" | "entered" | "close";
  status: "none" | "prepared" | "held" | "closed";
  entered_on: string;
  text: string;
  purpose?: string;
  /** The form was kept on an earlier day and led to no talk then: it is the form of this call. Its key, and its day. */
  form_of?: string;
  form_day?: string;
}

/** Splits `sql_talk_facts` rows into leftovers, open promises, and the six form parts (R65). */
export function parseTalkFacts(rows: readonly TalkFact[], purpose: string, day = ""): TalkBeside {
  const leftOver: TalkReminderItem[] = [];
  const promises: TalkReminderItem[] = [];
  const background: TalkBackgroundItem[] = [];
  const lessons: TalkLessonItem[] = [];
  const results: TalkResultItem[] = [];
  const homework: TalkHomeworkItem[] = [];
  const points: string[] = [];

  for (const r of rows) {
    if (r.what === "left") {
      leftOver.push({ key: r.key, day: r.day, text: r.text });
    } else if (r.what === "promise") {
      promises.push({ key: r.key, day: r.day, text: r.text, ...(day !== "" && r.talk_on === day ? { here: true } : {}) });
    } else if (r.what === "talk" || r.what === "stuck") {
      if (r.text.trim()) background.push({ key: r.key, day: r.day, kind: r.what, text: r.text });
    } else if (r.what === "lesson") {
      if (r.text.trim()) lessons.push({ key: r.key, day: r.day, text: r.text });
    } else if (r.what === "result") {
      const cut = r.text.lastIndexOf(": ");
      const label = cut >= 0 ? r.text.slice(0, cut) : r.text;
      const tail = cut >= 0 ? r.text.slice(cut + 2) : "";
      const ungraded = tail === "ungraded";
      // Never substitute `read_on` for an unknown test day; keep `day` empty and mark `dayUnknown`.
      const day = r.day.trim();
      results.push({
        key: r.key,
        day,
        dayUnknown: day === "",
        label,
        fraction: ungraded ? "" : tail,
        ungraded,
      });
    } else if (r.what === "homework") {
      const excused = r.text === "excused";
      homework.push({ key: r.key, day: r.day, text: excused ? "" : r.text, excused });
    }
  }

  for (const l of leftOver) if (l.text.trim()) points.push(l.text.trim());
  for (const p of promises) if (p.text.trim()) points.push(p.text.trim());
  for (const b of background) if (b.kind === "stuck" && !points.includes(b.text.trim())) points.push(b.text.trim());

  return {
    leftOver,
    promises,
    parts: { purpose, background, lessons, results, homework, points },
    storedPurpose: "",
    storedForm: "",
    storedResult: "",
  };
}

const linesOf = (form: string): string[] => form.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
/** "Points to cover", with or without its number or brackets: the one heading of a form under which the cards stand. */
const isHeading = (l: string): boolean => /^(\d+\.\s*)?\[?(Points to cover|나눌 이야기|Points|핵심)\]?\s*[:：]?$/i.test(l);
/** A form without it gives no cards, and the page says so. */
export const hasPoints = (form: string): boolean => linesOf(form).some(isHeading);
/** The points of a talk: first what the store has open (`stored`), then the lines that stand under the heading of the form, and no others. */
export function pointsFromForm(formText: string, stored: readonly string[]): string[] {
  const lines = linesOf(formText), at = lines.findIndex(isHeading), below = at < 0 ? [] : lines.slice(at + 1), end = below.findIndex((l) => /^\[.+\]$/.test(l));
  const picked = (end < 0 ? below : below.slice(0, end)).map((l) => l.replace(/^(?:[-*•]|\d+[.)])\s+/, "").trim());
  const unique: string[] = [];
  for (const item of [...stored, ...picked]) {
    // An empty part of a form is written as a dash; that is no point to talk about.
    if (item && !/^[-–—*•·]+$/.test(item) && !unique.includes(item)) unique.push(item);
    if (unique.length >= 30) break;
  }
  return unique;
}

const day = "2027-01-12";
const key = recordKey(PUPILS.altair.key, day);
const prepared = {
  key,
  revision: "r1",
  props: {
    status: "prepared" as const,
    purpose: "How the winter goes",
    form: "6. Points to cover\n- Pace\n- Homework\n- Next book",
  },
};
const sampleFacts: TalkFact[] = [
  { what: "lesson", key: `${PUPILS.altair.key}|2027-01-06`, day: "2027-01-06", text: "Linear equations, step 1", read_on: "", talk_on: "" },
  { what: "result", key: "lms:910000000007", day: "2027-01-06", text: "Linear equations, step 1: 9/10", read_on: "", talk_on: "" },
  { what: "homework", key: "h-invented-1", day: "2027-01-06", text: "100%", read_on: "", talk_on: "" },
  { what: "stuck", key: "k-invented-1", day: "2027-01-04", text: "Why both sides may be divided by the same number", read_on: "", talk_on: "" },
  { what: "promise", key: "n-invented-p", day: "2027-01-18", text: "Check next unit pacing", read_on: "", talk_on: "" },
];
const base: Fixture<Input, Facts, Edits> = {
  input: { student: PUPILS.altair.key, day },
  facts: { talk: prepared, facts: sampleFacts },
  edits: { text: "Shorter homework until March" },
  stops: [],
  ends: "kept",
};

export default job<Input, Facts, Edits, Content>({
  id: "counselling",
  input,
  facts,
  edits,
  reads: (i) => [
    { name: "talk", from: "object", type: "counseling", key: recordKey(i.student, i.day) },
    { name: "facts", from: "store", fn: "sql_talk_facts", args: { student: i.student, since: addDays(i.day, -90) } },
  ],
  derive: (_i, f, e) => {
    // The newest form that led to no talk is the form of this call, on whatever day the call comes.
    const waits = f.talk ? undefined : f.facts.filter((r) => r.what === "form" && r.day <= _i.day).sort((a, b) => b.day.localeCompare(a.day))[0];
    const its = waits && f.facts.find((r) => r.what === "purpose" && r.key === waits.key)?.text;
    const t: NonNullable<Facts["talk"]>["props"] | undefined = f.talk?.props ?? (waits && { status: "prepared", form: waits.text, ...(its ? { purpose: its } : {}) });
    const status: Content["status"] = t?.status ?? "none";
    const entered_on = t?.entered_on ?? "";
    const step: Content["step"] = !t ? "prepare" : t.status === "prepared" ? "result" : t.status === "held" && !entered_on ? "entered" : "close";
    const purpose = e.purpose ?? t?.purpose ?? "";
    const formText = e.form ?? (step === "prepare" ? e.text : undefined) ?? t?.form ?? "";
    const resultText = e.result ?? (step === "result" ? e.text : undefined) ?? t?.result ?? "";
    const activeText = step === "prepare" ? formText : step === "result" ? resultText : (resultText || formText);
    const stops: string[] = [];
    if (status === "closed") stops.push("counselling_closed");
    else if ((step === "prepare" || step === "result") && activeText.trim() === "") stops.push("text_empty");
    else if ((step === "prepare" || step === "result") && bytesIn(activeText) > BYTES.talk) stops.push("content_too_long");

    const beside: TalkBeside = {
      ...parseTalkFacts(f.facts, purpose, _i.day),
      storedPurpose: t?.purpose ?? "",
      storedForm: t?.form ?? "",
      storedResult: t?.result ?? "",
    };

    return {
      subject: _i.student,
      student: _i.student,
      thing: recordKey(_i.student, _i.day),
      day: _i.day,
      recipient: "",
      base: "",
      decisions: [],
      sittings: [],
      content: {
        step,
        status,
        entered_on,
        text: activeText,
        ...(purpose ? { purpose } : {}),
        ...(waits ? { form_of: waits.key, form_day: waits.day } : {}),
      },
      stops,
      beside,
    };
  },
  effects: [],
  // Buttons live inside the custom face drawing, so `view.presses` stays empty (no duplicate main button in the foot).
  view: (d, size) => {
    const b = d.beside as TalkBeside | undefined;
    const blocks = [
      ...(b?.leftOver.length ? [{ is: "list" as const, word: "talk.left_over", lines: b.leftOver.map((x) => ({ text: x.text, key: x.key, choice: x.day })) }] : []),
      ...(b?.promises.length ? [{ is: "list" as const, word: "talk.promises", lines: b.promises.map((x) => ({ text: x.text, key: x.key, choice: x.day, ...(x.here ? { kind: "here" } : {}) })) }] : []),
      { is: "list" as const, word: "talk.part_background", lines: (b?.parts.background ?? []).map((x) => ({ text: x.text, key: x.key, kind: x.kind, choice: x.day })) },
      { is: "list" as const, word: "talk.part_lessons", lines: (b?.parts.lessons ?? []).map((x) => ({ text: x.text, key: x.key, choice: x.day })) },
      { is: "list" as const, word: "talk.part_results", lines: (b?.parts.results ?? []).map((x) => ({ text: x.ungraded ? x.label : `${x.label}: ${x.fraction}`, key: x.key, kind: x.ungraded ? "ungraded" : "graded", choice: x.dayUnknown ? "" : x.day, ...(x.ungraded ? { mark: "warn" as const } : {}) })) },
      { is: "list" as const, word: "talk.part_homework", lines: (b?.parts.homework ?? []).map((x) => ({ text: x.text, key: x.key, kind: x.excused ? "excused" : "checked", choice: x.day })) },
      { is: "list" as const, word: "talk.part_points", lines: (b?.parts.points ?? []).map((t) => ({ text: t })) },
      { is: "edit" as const, word: d.content.step === "prepare" ? "form" : "result", field: d.content.step === "prepare" ? "form" : "result", text: d.content.text, limit: BYTES.talk },
      text("purpose", d.content.purpose ?? ""),
      ...(b?.storedForm ? [text("form", b.storedForm)] : []),
      ...(b?.storedResult ? [text("result", b.storedResult)] : []),
    ];
    return show(size, "counselling", blocks, []);
  },
  press: (i, d, f) => {
    const b = d.beside as TalkBeside | undefined;
    // Which of them this result closes the page knows: those that lie on a card, and the promises that were pushed home.
    const sees = [
      ...(f.talk ? [`counseling:${f.talk.key}`] : []),
      ...[...(b?.leftOver ?? []), ...(b?.promises ?? [])].map((x) => `reminder:${x.key}`),
    ];
    return {
      do: "keep_counselling",
      student: i.student,
      day: i.day,
      step: d.content.step,
      text: d.content.text,
      ...(d.content.purpose ? { purpose: d.content.purpose } : {}),
      left: [],
      closes: [],
      ...(d.content.form_of ? { form_of: d.content.form_of } : {}),
      sees,
    };
  },
  fixtures: {
    ok: base,
    refused: {
      ...base,
      facts: { ...base.facts, talk: { ...prepared, props: { ...prepared.props, status: "closed" } } },
      stops: ["counselling_closed"],
      ends: "stopped",
    },
    drift: { ...base, ends: "question" },
    unverified: { ...base, ends: "not_kept" },
  },
});
