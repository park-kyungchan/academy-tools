/** Non-drawing logic and state model for `counselling` (R65 to R68, R84). */
import { BYTES, bytesIn, cutBytes } from "../../../contract/bounds.ts";
import { hasPoints, pointsFromForm, type Content, type TalkBeside, type TalkReminderItem } from "../../../contract/job/kinds/counselling.ts";
import { WEEKDAYS } from "../../../contract/vocabulary.ts";
import { recordKey } from "../../../contract/keys.ts";
import { addDays } from "../../../contract/rules.ts";
import type { OpenJob } from "../../job.ts";

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

export interface TalkPartLine {
  key: string;
  /** What it is, and beside it what came of it: a score, a share; both as they are stored. */
  text: string;
  value: string;
  /** Its day as it is stored; "" when nobody knows it. */
  day: string;
  muted: boolean;
  /** One press makes a card for the call of it, and the same press takes it out again. */
  press: string;
  picked: boolean;
  pick: () => void;
}
export interface TalkPart {
  key: "purpose" | "background" | "lessons" | "results" | "homework" | "points";
  title: string;
  lines: TalkPartLine[];
  emptyText: string;
}
export interface TalkCard {
  index: number;
  text: string;
  said: boolean;
  press: string;
  /** Where it comes from, while the store still says so. */
  from: "left" | "promise" | "stuck" | "";
  day: string;
  /** An open promise can be told as kept without a talk. */
  kept?: (() => void) | undefined;
  /** He put it there himself, before or during the call, and can take it out again. */
  own: boolean;
  drop: () => void;
}
export interface TalkKey {
  press: string;
  text: string;
  off: string;
  offText: string;
  go: () => void;
}

export interface TalkModel {
  loaded: boolean;
  status: Content["status"];
  statusText: string;
  enteredOn: string;
  enteredText: string;
  dirty: boolean;
  savedNotice: boolean;
  copied: boolean;
  copyManual: boolean;
  copyText: string;
  purpose: string;
  formText: string;
  /** He has written in the form himself, so it is no longer made from what is stored. */
  formOwn: boolean;
  /** So many of the oldest lines are not in the form, because the store takes no longer one. */
  formDropped: number;
  resultText: string;
  /** The result that the store has. */
  resultKept: string;
  /** What he types, else the promise of this talk that stands. */
  promiseText: string;
  promiseDue: string;
  /** What he typed is another promise than the one that stands; it takes its place. */
  promiseChanged: boolean;
  /** The day of the form when it was kept on an earlier one; "" for a form of this day. */
  formDay: string;
  /** The kept form has no heading for the points, so it gives no cards. */
  noHeading: boolean;
  formBytes: number;
  formLimit: number;
  resultBytes: number;
  resultLimit: number;
  leftOver: TalkReminderItem[];
  promises: TalkReminderItem[];
  parts: TalkPart[];
  cards: TalkCard[];
  cardsLeftCount: number;
  cardsLeftText: string;
  newCardText: string;
  keys: {
    fill: TalkKey;
    addCard: TalkKey;
    prepare: TalkKey;
    result: TalkKey;
    copy: TalkKey;
    entered: TalkKey;
    close: TalkKey;
  };
  labels: {
    leftOver: string;
    promises: string;
    fromNote: string;
    purpose: string;
    purposePlaceholder: string;
    form: string;
    formPlaceholder: string;
    result: string;
    resultPlaceholder: string;
    cards: string;
    cardsHint: string;
    cardSaid: string;
    cardLeft: string;
    cardAddPlaceholder: string;
    noCards: string;
    promiseLabel: string;
    promiseDue: string;
    promiseDueNote: string;
    appNote: string;
    copy: string;
    copied: string;
    copyByHand: string;
    entered: string;
    close: string;
    saved: string;
    room: string;
  };
  setPurpose: (v: string) => void;
  setForm: (v: string) => void;
  setResult: (v: string) => void;
  setPromiseText: (v: string) => void;
  setPromiseDue: (v: string) => void;
  setNewCard: (v: string) => void;
  toggleCard: (index: number) => void;
  addCard: () => void;
  /** He says that an open promise is kept: it ends and comes back in no talk. */
  promiseKept: (key: string) => void;
}

const TYPED_SAID = "talk:said";
const TYPED_EXTRA = "talk:extra";
const TYPED_PICKS = "talk:picks";
/** What went out with the last result: the page keeps his words until then, and must not send the same promise with a corrected result. */
const TYPED_SENT = "talk:sent";
const TYPED_NEW_CARD = "talk:new-card";
/** As many cards as one press of the contract carries (`left`). */
const MOST_CARDS = 30;
const LOOK_AHEAD = 60;
const TYPED_COPIED = "talk:copied";
const TYPED_COPY_MANUAL = "talk:copy-manual";

function readList(job: OpenJob, key: string): string[] {
  const raw = job.typed.get(key);
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

function writeList(job: OpenJob, key: string, values: readonly string[]): void {
  job.typed.set(key, JSON.stringify(values));
}

function readSaid(job: OpenJob): Set<string> {
  return new Set(readList(job, TYPED_SAID));
}

/** What was said, and the cards he added, lie on this device until the result is kept: a reload in the middle of the call loses neither (R68). */
const saidId = (talk: string): string => `talk-said:${talk}`;
const talkOf = (job: OpenJob): string => (job.answer?.content as Partial<Content> | undefined)?.form_of ?? recordKey(String(job.input["student"] ?? job.subject), job.day);
const fetched = new WeakMap<OpenJob, string>();
function layDown(job: OpenJob): void {
  void job.desk.device.files.keep(saidId(talkOf(job)), new Blob([JSON.stringify([readList(job, TYPED_SAID), readList(job, TYPED_EXTRA)])])).catch(() => { /* the page still has it */ });
}
/** Called when a draft has arrived, never while drawing. */
export function arrived(job: OpenJob): void {
  const status = (job.answer?.content as Partial<Content> | undefined)?.status, id = saidId(talkOf(job)), { files } = job.desk.device;
  if (status === "held" || status === "closed") { const before = fetched.get(job) ?? id; if (before !== "done") { fetched.set(job, "done"); for (const x of new Set([id, before])) void files.drop(x).catch(() => { /* it is read by no other talk */ }); } return; }
  if (status !== "prepared" || fetched.get(job) === id) return;
  fetched.set(job, id);
  void files.get(id).then(async (r) => {
    if (!r.here) return;
    const lists: unknown = JSON.parse(await r.file.text());
    if (!Array.isArray(lists)) return;
    // What he has pressed on this page meanwhile is newer.
    for (const [i, key] of [TYPED_SAID, TYPED_EXTRA].entries()) if (!job.typed.has(key) && Array.isArray(lists[i])) writeList(job, key, (lists[i] as unknown[]).filter((x): x is string => typeof x === "string"));
    job.desk.touch();
  }).catch(() => { /* then the cards stand up again, as without a device that keeps */ });
}

function sawFor(job: OpenJob, obj: string): string {
  const fromAnswer = job.answer?.saw?.[obj];
  return fromAnswer !== undefined ? fromAnswer : job.desk.revisionOf(obj);
}

/** The next lesson of the pupil after `day`: the days of the class and what the calendar says of them. A week later when no class is known. */
export function nextLessonAfter(job: OpenJob, student: string, day: string): string {
  const { desk } = job, days = desk.board?.days ?? [], weekdays = new Set(desk.rows().filter((r) => r.part === "class" && r.student === student).flatMap((r) => r.text.split(" ")));
  const kindOn = (d: string): string => (days.find((x) => x.day === d && x.student === student) ?? days.find((x) => x.day === d && x.student === ""))?.kind ?? "";
  if (weekdays.size === 0) { let d = addDays(day, 7); for (let i = 0; i < LOOK_AHEAD && kindOn(d) === "closed"; i++) d = addDays(d, 1); return d; }
  for (let i = 1; i <= LOOK_AHEAD; i++) {
    const d = addDays(day, i), kind = kindOn(d), usual = weekdays.has(WEEKDAYS[(new Date(`${d}T00:00:00Z`).getUTCDay() + 6) % 7]!);
    if (kind === "extra_lesson" || kind === "moved_lesson" || (usual && kind !== "closed")) return d;
  }
  return addDays(day, 7);
}

/** The same form, short enough for the store: of the longest part the oldest line goes first, and the page says how many went. */
export function formThatFits(job: OpenJob, beside: TalkBeside, purpose: string): { text: string; dropped: number } {
  const parts = { ...beside.parts, background: [...beside.parts.background], lessons: [...beside.parts.lessons], results: [...beside.parts.results], homework: [...beside.parts.homework] };
  const whole = parts.background.length + parts.lessons.length + parts.results.length + parts.homework.length;
  let text = composeFormText(job, { ...beside, parts }, purpose);
  for (let over = bytesIn(text) - BYTES.talk; over > 0; over = bytesIn(text) - BYTES.talk) {
    const longest = [parts.results, parts.lessons, parts.homework, parts.background].sort((a, b) => b.length - a.length)[0]!;
    if (longest.length < 2) break;
    longest.pop();
    text = composeFormText(job, { ...beside, parts }, purpose);
  }
  return { text, dropped: whole - parts.background.length - parts.lessons.length - parts.results.length - parts.homework.length };
}

/** Composes a plain editable form text from the six structured parts in the active language. */
export function composeFormText(job: OpenJob, beside: TalkBeside, purpose: string): string {
  const w = (code: string, fill?: Record<string, string | number>): string => job.desk.word(code, fill);
  const lines: string[] = [];
  if (beside.leftOver.length > 0) {
    lines.push(`[${w("talk.left_over")}]`);
    for (const x of beside.leftOver) lines.push(`- ${x.text}${x.day ? ` (${x.day})` : ""}`);
  }
  if (beside.promises.length > 0) {
    lines.push(`[${w("talk.promises")}]`);
    for (const x of beside.promises) lines.push(`- ${x.text}${x.day ? ` (${x.day})` : ""}`);
  }
  lines.push(`1. ${w("talk.part_purpose")}`);
  lines.push(purpose.trim() || "-");
  lines.push(`2. ${w("talk.part_background")}`);
  if (beside.parts.background.length === 0) lines.push("-");
  else for (const x of beside.parts.background) lines.push(`- ${x.day ? `[${x.day}] ` : ""}${x.text}`);
  lines.push(`3. ${w("talk.part_lessons")}`);
  if (beside.parts.lessons.length === 0) lines.push("-");
  else for (const x of beside.parts.lessons) lines.push(`- ${x.day ? `[${x.day}] ` : ""}${x.text}`);
  lines.push(`4. ${w("talk.part_results")}`);
  if (beside.parts.results.length === 0) lines.push("-");
  else for (const x of beside.parts.results) {
    const dayStr = x.dayUnknown ? w("talk.day_unknown") : x.day;
    lines.push(x.ungraded ? `- [${dayStr}] ${x.label}: ${w("talk.ungraded_note")}` : `- [${dayStr}] ${x.label}: ${x.fraction}`);
  }
  lines.push(`5. ${w("talk.part_homework")}`);
  if (beside.parts.homework.length === 0) lines.push("-");
  else for (const x of beside.parts.homework) lines.push(`- [${x.day}] ${x.excused ? w("excused") : x.text}`);
  lines.push(`6. ${w("talk.part_points")}`);
  // An open promise stands on top with its day; once it is kept, no line of an older form may bring it back.
  const points = beside.parts.points.filter((x) => !beside.promises.some((p) => p.text.trim() === x));
  if (points.length === 0) lines.push("-");
  else for (const x of points) lines.push(`- ${x}`);
  return lines.join("\n");
}

function makeKey(job: OpenJob, press: string, wordCode: string, off: string, go: () => void): TalkKey {
  const w = (code: string): string => job.desk.word(code);
  return {
    press,
    text: w(wordCode),
    off,
    offText: off ? w(off) : "",
    go: () => { if (!off) go(); },
  };
}

export function model(job: OpenJob): TalkModel {
  const { desk } = job;
  const w = (code: string, fill?: Record<string, string | number>): string => desk.word(code, fill);
  const student = String(job.input["student"] ?? job.subject);
  const day = job.day;
  const talkObj = `counseling:${recordKey(student, day)}`;
  const c = job.answer?.content as Partial<Content> | undefined;
  const loaded = job.answer !== undefined && job.answer.code !== "reading" && c !== undefined && typeof c.status === "string";
  const status: Content["status"] = loaded ? c.status! : "none";
  const enteredOn = loaded ? (c.entered_on ?? "") : "";
  const held = job.held(talkObj);
  // Read structured facts from the view blocks forwarded by both the service and the invented class.
  const viewBlocks = (job.shown?.view.pages ?? []).flatMap((p) => p.blocks);
  const listOf = (word: string) => {
    const b = viewBlocks.find((x) => x.is === "list" && x.word === word);
    return b && b.is === "list" ? b.lines : [];
  };
  const textOf = (word: string): string => {
    const b = viewBlocks.find((x) => x.is === "text" && x.word === word);
    return b && b.is === "text" ? b.text : "";
  };
  /** Promises that he has just told as kept: they are gone here before the draft is read anew. */
  const told = new Set(listOf("talk.promises").filter((l) => desk.remindedAs(l.key ?? "") !== "").map((l) => l.text.trim()));
  const facts: TalkBeside = {
    leftOver: listOf("talk.left_over").map((l) => ({ key: l.key ?? "", day: l.choice ?? "", text: l.text })),
    promises: listOf("talk.promises").filter((l) => desk.remindedAs(l.key ?? "") === "").map((l) => ({ key: l.key ?? "", day: l.choice ?? "", text: l.text, ...(l.kind === "here" ? { here: true } : {}) })),
    parts: {
      purpose: textOf("purpose"),
      background: listOf("talk.part_background").map((l) => ({ key: l.key ?? "", day: l.choice ?? "", kind: l.kind === "stuck" ? "stuck" : "talk", text: l.text })),
      lessons: listOf("talk.part_lessons").map((l) => ({ key: l.key ?? "", day: l.choice ?? "", text: l.text })),
      results: listOf("talk.part_results").map((l) => {
        const ungraded = l.kind === "ungraded";
        const cut = ungraded ? -1 : l.text.lastIndexOf(": ");
        const label = cut >= 0 ? l.text.slice(0, cut) : l.text;
        const fraction = ungraded || cut < 0 ? "" : l.text.slice(cut + 2);
        const day = l.choice ?? "";
        return { key: l.key ?? "", day, dayUnknown: day === "", label, fraction, ungraded };
      }),
      homework: listOf("talk.part_homework").map((l) => ({ key: l.key ?? "", day: l.choice ?? "", text: l.text, excused: l.kind === "excused" })),
      points: listOf("talk.part_points").map((l) => l.text).filter((x) => !told.has(x)),
    },
    storedPurpose: textOf("purpose"),
    storedForm: textOf("form"),
    storedResult: textOf("result"),
  };

  const purpose = typeof job.edits["purpose"] === "string"
    ? job.edits["purpose"]
    : (typeof c?.purpose === "string" ? c.purpose : facts.storedPurpose);
  const picks = readList(job, TYPED_PICKS);
  const formOwn = typeof job.edits["form"] === "string" && status === "none";
  const composed = !formOwn && facts.storedForm === "" && status === "none" && loaded
    ? formThatFits(job, { ...facts, parts: { ...facts.parts, points: [...new Set([...facts.parts.points, ...picks])] } }, purpose)
    : { text: "", dropped: 0 };
  const formText = typeof job.edits["form"] === "string" ? job.edits["form"] : (facts.storedForm || composed.text);
  const [sentTap = "", sentResult = "", sentPromise = ""] = readList(job, TYPED_SENT), sentHow = sentTap ? desk.said.get(sentTap)?.how : undefined;
  const landed = sentTap !== "" && (sentHow === "kept" || (sentHow === undefined && (status === "held" || status === "closed")));
  const resultText = typeof job.edits["result"] === "string" && !(landed && facts.storedResult !== "" && job.edits["result"] === sentResult)
    ? job.edits["result"]
    : (facts.storedResult || (typeof job.edits["text"] === "string" && status === "prepared" ? job.edits["text"] : ""));
  const stands = status === "held" ? facts.promises.find((x) => x.here) : undefined;
  const typedPromise = typeof job.edits["promise_text"] === "string" && !(landed && job.edits["promise_text"].trim() === sentPromise) ? job.edits["promise_text"] : undefined;
  const promiseText = typedPromise ?? stands?.text ?? "";
  const promiseDue = typeof job.edits["promise_due"] === "string" ? job.edits["promise_due"] : stands?.day || nextLessonAfter(job, student, day);
  const promiseChanged = status === "held" && (typedPromise !== undefined || (stands !== undefined && typeof job.edits["promise_due"] === "string")) && (promiseText.trim() !== (stands?.text ?? "") || (stands !== undefined && promiseDue.trim() !== stands.day));

  const saidSet = readSaid(job);
  const extraCards = readList(job, TYPED_EXTRA);
  const baseCardTexts = pointsFromForm(formText || facts.storedForm, facts.parts.points);
  const allCardTexts = [...baseCardTexts];
  for (const extra of extraCards) if (extra && !allCardTexts.includes(extra)) allCardTexts.push(extra);
  const cameFrom = (text: string): { from: TalkCard["from"]; day: string } => {
    const same = (x: { text: string }): boolean => x.text.trim() === text, left = facts.leftOver.find(same), promise = facts.promises.find(same), stuck = facts.parts.background.find((x) => x.kind === "stuck" && same(x));
    return left ? { from: "left", day: left.day } : promise ? { from: "promise", day: promise.day } : stuck ? { from: "stuck", day: stuck.day } : { from: "", day: "" };
  };
  const cards: TalkCard[] = allCardTexts.map((text, index) => ({
    index,
    text,
    said: saidSet.has(text),
    press: `card:${index}`,
    ...cameFrom(text),
    kept: (() => { const p = facts.promises.find((x) => x.text.trim() === text); return p && (() => promiseKept(p.key)); })(),
    own: (status === "none" ? picks : extraCards).includes(text),
    drop: () => pick(text),
  }));
  // The cards go to the next talk once, with the first result. A result that he corrects takes none along (R68).
  const unsaid = status === "held" || status === "closed" ? [] : cards.filter((x) => !x.said);
  // A promise that he did not come to is open as it was, with its day: it needs no second reminder.
  const leftCards = unsaid.filter((x) => x.from !== "promise").map((x) => x.text);

  const formBytes = bytesIn(formText);
  const resultBytes = bytesIn(resultText);
  const copyText = (status === "held" || status === "closed" ? (resultText || facts.storedResult) : (resultText || formText)).trim();

  const dirty = Object.keys(job.edits).length > 0;
  const savedNotice = job.said?.how === "kept" && !dirty && status !== "none";
  const copied = job.typed.get(TYPED_COPIED) === "yes" && job.typed.get("talk:copied-text") === copyText && copyText !== "";
  const copyManual = job.typed.get(TYPED_COPY_MANUAL) === "yes" && copyText !== "";
  const newCardText = job.typed.get(TYPED_NEW_CARD) ?? "";

  // His last press here is not read back yet: a second one would open the same reminders again, since each press names them anew.
  const last = job.said?.press.do === "keep_counselling" ? job.said : undefined, lastStep = last?.press.do === "keep_counselling" ? last.press.step : "";
  const going = last && (last.how === "waiting" || last.how === "asking") ? (desk.outbox.line && desk.device.online() ? "being_kept" : "kept_offline_wait")
    : last?.how === "kept" && ((lastStep === "prepare" && status === "none") || (lastStep === "result" && (status === "none" || status === "prepared"))) ? "being_kept" : "";
  const baseOff = !loaded ? (job.why || "being_made_ready") : held || going;
  const prepareOff = baseOff
    || (status === "closed" ? "counselling_closed"
      : status !== "none" ? "talk.already_prepared"
        : formText.trim() === "" ? "text_empty"
          : formBytes > BYTES.talk ? "content_too_long" : "");

  const promiseInvalid = promiseText.trim() !== "" && !ISO_DAY.test(promiseDue.trim());
  const promiseTooLong = bytesIn(promiseText.trim()) > BYTES.reminder;
  const leftTooLong = leftCards.some((x) => bytesIn(x) > BYTES.reminder);
  const resultOff = baseOff
    || (status === "closed" ? "counselling_closed"
      : resultText.trim() === "" ? "text_empty"
        : resultBytes > BYTES.talk ? "content_too_long"
          : promiseInvalid ? "day_missing"
            : promiseTooLong || leftTooLong ? "talk.card_too_long" : "");

  const copyOff = !loaded ? (job.why || "being_made_ready") : copyText === "" ? "text_empty" : "";
  const enteredOff = baseOff
    || (status !== "held" && status !== "closed" ? "not_held"
      : enteredOn !== "" ? "talk.already_entered" : "");
  const closeOff = baseOff
    || (status === "closed" ? "counselling_closed"
      : status !== "held" ? "not_held" : "");

  const sendPrepare = (): void => {
    if (prepareOff) return;
    // What was left over stays open: a form is no talk, and the call may never come (R66).
    const saw: Record<string, string> = { [talkObj]: sawFor(job, talkObj) };
    job.give({
      do: "keep_counselling",
      student,
      day,
      step: "prepare",
      text: formText,
      ...(purpose.trim() ? { purpose: purpose.trim() } : {}),
      left: [],
      closes: [],
      saw,
    }, undefined, undefined, ["form", "purpose", "text"]);
    desk.touch();
  };

  const sendResult = (): void => {
    if (resultOff) return;
    // With the first result: each point left over that lies on a card (said, or left anew by `left`), and each promise that was pushed home. With a corrected one: the promise that gives way.
    const on = new Set(cards.map((x) => x.text)), home = new Set(cards.filter((x) => x.said).map((x) => x.text));
    const closes = status === "held" ? (promiseChanged && stands ? [stands.key] : [])
      : [...facts.leftOver.filter((x) => on.has(x.text.trim())), ...facts.promises.filter((x) => home.has(x.text.trim()))].map((x) => x.key);
    const saw: Record<string, string> = { [talkObj]: sawFor(job, talkObj) };
    for (const k of closes) saw[`reminder:${k}`] = sawFor(job, `reminder:${k}`);
    const trimmedPromise = status === "held" && !promiseChanged ? "" : promiseText.trim();
    const sent = job.give({
      do: "keep_counselling",
      student,
      day,
      step: "result",
      text: resultText,
      ...(purpose.trim() ? { purpose: purpose.trim() } : {}),
      left: leftCards.slice(0, MOST_CARDS),
      ...(trimmedPromise ? { promise: { text: trimmedPromise, due: promiseDue.trim() } } : {}),
      closes,
      ...(status === "prepared" && c?.form_of ? { form_of: c.form_of } : {}),
      saw,
    }, undefined, undefined, ["result", "promise_text", "promise_due", "text"]);
    if (sent) {
      writeList(job, TYPED_SENT, [sent, resultText, trimmedPromise]);
      job.typed.delete(TYPED_COPIED);
      job.typed.delete(TYPED_COPY_MANUAL);
    }
    desk.touch();
  };

  const doCopy = (): void => {
    if (copyOff) return;
    void desk.device.copy(copyText).then((res) => {
      if (res.here) {
        job.typed.set(TYPED_COPIED, "yes");
        job.typed.set("talk:copied-text", copyText);
        job.typed.delete(TYPED_COPY_MANUAL);
      } else {
        job.typed.delete(TYPED_COPIED);
        job.typed.set(TYPED_COPY_MANUAL, "yes");
      }
      desk.touch();
    });
  };

  const sendEntered = (): void => {
    if (enteredOff) return;
    job.give({
      do: "keep_counselling",
      student,
      day,
      step: "entered",
      text: "",
      left: [],
      closes: [],
      saw: { [talkObj]: sawFor(job, talkObj) },
    }, undefined, undefined, []);
    desk.touch();
  };

  const sendClose = (): void => {
    if (closeOff) return;
    job.give({
      do: "keep_counselling",
      student,
      day,
      step: "close",
      text: "",
      left: [],
      closes: [],
      saw: { [talkObj]: sawFor(job, talkObj) },
    }, undefined, undefined, []);
    desk.touch();
  };

  /** One line for a card: a text of several lines is one point, no longer than a reminder may be. */
  const oneLine = (x: string): string => cutBytes(x.split(/\r?\n/).map((l) => l.replace(/^(?:[-*•]|\d+[.)])\s+/, "").trim()).filter(Boolean).join(" / "), BYTES.reminder);
  function promiseKept(key: string): void { if (desk.remindedAs(key) === "") desk.reminded(key); }
  const pick = (text: string): void => {
    if (!text || status === "held" || status === "closed") return;
    const isCard = cards.some((x) => x.text === text), key = status === "none" ? TYPED_PICKS : TYPED_EXTRA, list = readList(job, key);
    if (formOwn) {
      const lines = formText.split("\n"), at = lines.lastIndexOf(`- ${text}`);
      if (at < 0 && !isCard) { job.set({ form: `${formText.replace(/\n-?\s*$/, "")}${hasPoints(formText) ? "" : `\n6. ${w("talk.part_points")}`}\n- ${text}` }); return; }
      if (at >= 0) { lines.splice(at, 1); job.set({ form: lines.join("\n") }); return; }
    }
    if (list.includes(text)) writeList(job, key, list.filter((x) => x !== text));
    else if (!isCard && cards.length < MOST_CARDS) writeList(job, key, [...list, text]);
    if (key === TYPED_EXTRA) layDown(job);
    desk.touch();
  };
  /** Before the form is kept his own point goes into it, so that it stands on every device; after that it lives on this page (R68). */
  const addOwn = (): void => {
    const next = newCardText.trim();
    job.typed.delete(TYPED_NEW_CARD);
    if (cards.some((x) => x.text === next)) desk.touch(); else pick(next);
  };
  const line = (part: string, key: string, text: string, value: string, day: string, card: string, muted = false): TalkPartLine => {
    const one = oneLine(card);
    return { key: key || text, text, value, day, muted, press: `pick:${part}:${key || text}`, picked: cards.some((x) => x.text === one), pick: () => pick(one) };
  };
  const empty = w("talk.no_facts");
  const parts: TalkPart[] = [
    { key: "purpose", title: w("talk.part_purpose"), emptyText: empty, lines: purpose.trim() ? [line("purpose", "purpose", purpose.trim(), "", "", purpose)] : [] },
    { key: "background", title: w("talk.part_background"), emptyText: empty, lines: facts.parts.background.map((x) => line("background", x.key, x.text, x.kind === "stuck" ? w("stuck") : w("counselling"), x.day, x.text)) },
    { key: "lessons", title: w("talk.part_lessons"), emptyText: empty, lines: facts.parts.lessons.map((x) => line("lessons", x.key, x.text, "", x.day, x.text)) },
    { key: "results", title: w("talk.part_results"), emptyText: empty, lines: facts.parts.results.map((x) => line("results", x.key, x.label, x.ungraded ? w("talk.ungraded_note") : x.fraction, x.day, `${x.label}: ${x.ungraded ? w("talk.ungraded_note") : x.fraction}`, x.ungraded)) },
    { key: "homework", title: w("talk.part_homework"), emptyText: empty, lines: facts.parts.homework.map((x) => line("homework", x.key, w("homework"), x.excused ? w("excused") : x.text, x.day, `${w("homework")} ${x.excused ? w("excused") : x.text}${x.day ? ` (${x.day})` : ""}`, x.excused)) },
    { key: "points", title: w("talk.part_points"), emptyText: empty, lines: facts.parts.points.map((x) => line("points", x, x, "", "", x)) },
  ];

  const statusWord: Record<Content["status"], string> = {
    none: "talk.status_none",
    prepared: "talk.status_prepared",
    held: "talk.status_held",
    closed: "talk.status_closed",
  };

  return {
    loaded,
    status,
    statusText: w(statusWord[status]),
    enteredOn,
    enteredText: enteredOn ? w("talk.entered_on", { day: enteredOn }) : "",
    dirty,
    savedNotice,
    copied,
    copyManual,
    copyText,
    purpose,
    formText,
    formOwn,
    formDropped: composed.dropped,
    resultText,
    resultKept: facts.storedResult,
    promiseText,
    promiseDue,
    promiseChanged,
    formDay: (status === "prepared" && c?.form_day) || "",
    noHeading: formText.trim() !== "" && status !== "held" && status !== "closed" && !hasPoints(formText),
    formBytes,
    formLimit: BYTES.talk,
    resultBytes,
    resultLimit: BYTES.talk,
    leftOver: facts.leftOver,
    promises: facts.promises,
    parts,
    cards,
    cardsLeftCount: unsaid.length,
    cardsLeftText: w("talk.cards_left_n", { n: unsaid.length }),
    newCardText,
    keys: {
      fill: makeKey(job, "talk:fill", "talk.fill_from_facts", status === "closed" ? "counselling_closed" : status !== "none" ? "talk.already_prepared" : "", () => {
        // Back to what is stored: only what he wrote in the form himself goes, what he picked stays.
        delete job.edits["form"];
        job.set({});
      }),
      addCard: makeKey(job, "talk:add-card", "talk.card_add", !loaded ? "being_made_ready" : cards.length >= MOST_CARDS ? "talk.cards_full" : newCardText.trim() === "" ? "text_empty" : bytesIn(newCardText.trim()) > BYTES.reminder ? "talk.card_too_long" : "", () => {
        addOwn();
      }),
      prepare: makeKey(job, "talk:prepare", "counselling_prepare", prepareOff, sendPrepare),
      result: makeKey(job, "talk:result", "counselling_result", resultOff, sendResult),
      copy: makeKey(job, "talk:copy", "copy", copyOff, doCopy),
      entered: makeKey(job, "talk:entered", "counselling_entered", enteredOff, sendEntered),
      close: makeKey(job, "talk:close", "counselling_close", closeOff, sendClose),
    },
    labels: {
      leftOver: w("talk.left_over"),
      promises: w("talk.promises"),
      fromNote: w("talk.from_note"),
      purpose: w("talk.part_purpose"),
      purposePlaceholder: w("talk.purpose_placeholder"),
      form: w("form"),
      formPlaceholder: w("talk.form_placeholder"),
      result: w("result"),
      resultPlaceholder: w("talk.result_placeholder"),
      cards: w("talk.cards"),
      cardsHint: w("talk.cards_hint"),
      cardSaid: w("talk.card_said"),
      cardLeft: w("talk.card_left"),
      cardAddPlaceholder: w("talk.card_add_placeholder"),
      noCards: w("talk.no_cards"),
      promiseLabel: w("talk.promise_label"),
      promiseDue: w("talk.promise_due"),
      promiseDueNote: w("talk.promise_due_note"),
      appNote: w("talk.app_note"),
      copy: w("copy"),
      copied: w("talk.copied"),
      copyByHand: w("copy_by_hand"),
      entered: w("counselling_entered"),
      close: w("counselling_close"),
      saved: w("talk.saved_this"),
      room: w("room_left"),
    },
    setPurpose: (v) => { job.set({ purpose: v }, true); },
    setForm: (v) => { job.set({ form: v }, true); },
    setResult: (v) => {
      job.typed.delete(TYPED_COPIED);
      job.typed.delete(TYPED_COPY_MANUAL);
      job.set({ result: v }, true);
    },
    setPromiseText: (v) => { job.set({ promise_text: v }, true); },
    setPromiseDue: (v) => { job.set({ promise_due: v }, true); },
    setNewCard: (v) => { job.typed.set(TYPED_NEW_CARD, v); desk.touch(); },
    toggleCard: (index) => {
      const target = cards[index];
      if (!target) return;
      const next = readSaid(job);
      if (next.has(target.text)) next.delete(target.text);
      else next.add(target.text);
      writeList(job, TYPED_SAID, [...next]);
      layDown(job);
      desk.touch();
    },
    addCard: () => {
      if (newCardText.trim() && bytesIn(newCardText.trim()) <= BYTES.reminder && cards.length < MOST_CARDS) addOwn();
    },
    promiseKept,
  };
}
