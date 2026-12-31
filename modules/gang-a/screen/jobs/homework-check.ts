/**
 * The face of `homework_check` (R14 to R17, R5, R7, R89 of jobs.md): his homework as one strip of paper, and the rack of stamps under his
 * thumb (IDEAS.md, "Homework check"). A line that is missing is torn out of the strip. Stamping a grade keeps the check, and nothing else does:
 * until it is kept the stamp stands on the paper, the red imprint comes only with `kept`, and pressing either takes the check back.
 */
import type { Content, TabInfo } from "../../contract/job/kinds/homework-check.ts";
import { HOMEWORK_GRADES, shareDone } from "../../contract/rules/propose.ts";
import { ABSENT_REASONS, type HomeworkHow } from "../../contract/vocabulary.ts";
import { h, type Child, type Node0 } from "../dom.ts";
import { waitingFor, type Face } from "../frame.ts";
import type { OpenJob } from "../job.ts";
import { icon } from "../views/plate.ts";
import { knows } from "../words.ts";

const gradeWord = (code: string | undefined): string => (code !== undefined && /^[0-5]$/.test(code) ? `hw_grade_${code}` : "not_known");
const gradeSlipKey = (code: string | undefined): string => (code === "0" ? "hw_grade_0" : HOMEWORK_GRADES.find(([c]) => c === code)?.[1] ?? "not_known");
/** Why a pupil who is here has nothing to show. Kept as words: the codes (ABSENT_REASONS) belong to an absence, so the two are told apart. */
const EXCUSES = ["hw_why_ill", "hw_why_book", "hw_why_family", "hw_why_school"] as const;
const HOW_WORD: Readonly<Record<HomeworkHow, string>> = { solve: "hw_how_solve", correct: "hw_how_correct", preview: "hw_how_preview", preview_video: "hw_how_video" };
/** So long the drawer slides (tools.css, `pulled`), so long it lies still before a stamp takes a press (R13 of screen.md), and so long after a press that came too early. */
const SLIDE_MS = 260, STILL_MS = 600, HURRY_MS = 350;
/** Books that came by "Next", until their stamps may be pressed; 0 while the rack was not drawn yet. */
const RESTS = new WeakMap<OpenJob, number>();
function restUntil(job: OpenJob, at: number): void { RESTS.set(job, at); setTimeout(() => job.desk.touch(), Math.max(0, at - job.desk.clock()) + 5); }
function rests(job: OpenJob, loaded: boolean): boolean {
  const at = RESTS.get(job);
  if (at === undefined) return false;
  if (!loaded) return true;
  if (at === 0) { restUntil(job, job.desk.clock() + SLIDE_MS + STILL_MS); return true; }
  if (job.desk.clock() < at) return true;
  RESTS.delete(job);
  return false;
}
/** A press on what rests does nothing, and a hand that goes on tapping waits until it has paused. */
function tooEarly(job: OpenJob): void { restUntil(job, Math.max(RESTS.get(job) ?? 0, job.desk.clock() + HURRY_MS)); }

const reasonText = (job: OpenJob, reason: string): string => ((ABSENT_REASONS as readonly string[]).includes(reason) && knows(reason) ? job.desk.word(reason) : reason);

/** Returns lines of a standing check that match no current tab, preserving equal lines as separate tabs. */
function unmatchedLines(tabs: readonly { text: string }[], notDone: readonly string[]): string[] {
  const used = new Set<number>();
  const unmatched: string[] = [];
  for (const line of notDone) {
    const idx = tabs.findIndex((t, i) => !used.has(i) && t.text === line);
    if (idx >= 0) used.add(idx);
    else unmatched.push(line);
  }
  return unmatched;
}

function stateOf(job: OpenJob) {
  const hwKey = String(job.input["homework"] ?? "");
  const hwObj = `homework:${hwKey}`;
  const c = job.answer?.content as Partial<Content> | undefined;
  const loaded = job.answer !== undefined && job.answer.code !== "reading" && c !== undefined && Array.isArray(c.tabs);
  const tabs: readonly TabInfo[] = loaded ? c.tabs! : [];
  const rawTorn = job.edits["torn"];
  const tornSet = new Set<number>(
    Array.isArray(rawTorn)
      ? rawTorn.filter((n): n is number => typeof n === "number" && n >= 0 && n < tabs.length)
      : tabs.filter((t) => t.torn).map((t) => t.index),
  );
  const torn = [...tornSet].sort((a, b) => a - b);
  const hasTornEdit = job.edits["torn"] !== undefined || job.edits["not_done"] !== undefined || job.edits["unmatched_torn"] !== undefined;
  const excused = loaded && (c.absent_reason !== undefined || c.standing_state === "excused") && !hasTornEdit && job.edits["grade"] === undefined;
  const checked = loaded && (c.standing_state === "checked" || c.standing_state === "excused");
  const standingMissing = loaded && c.standing_state === "checked" ? (c.standing_not_done ?? []) : [];
  const unmatchedStanding = loaded && c.standing_state === "checked" ? unmatchedLines(tabs, standingMissing) : [];
  const rawUnmatchedTorn = job.edits["unmatched_torn"];
  const unmatchedTornSet = new Set<number>(
    Array.isArray(rawUnmatchedTorn)
      ? rawUnmatchedTorn.filter((n): n is number => typeof n === "number" && n >= 0 && n < unmatchedStanding.length)
      : unmatchedStanding.map((_, i) => i),
  );
  const unmatchedTorn = [...unmatchedTornSet].sort((a, b) => a - b);
  const totalParts = tabs.length + unmatchedStanding.length;
  const totalTorn = torn.length + unmatchedTorn.length;
  const held = job.held(hwObj);
  // Excused while he is here: not by an absence, and a grade can still take its place.
  const excuse = loaded && c.standing_state === "excused" && c.standing_absent && !(ABSENT_REASONS as readonly string[]).includes(c.standing_absent) ? c.standing_absent : "";
  // Nothing is known before he tears a tab, stamps a grade, or opens a standing check whose missing lines match tabs.
  const known = loaded && !excused && (hasTornEdit || (c.standing_state === "checked" && unmatchedStanding.length === 0));
  const share: number | null = known
    ? shareDone(totalParts, totalTorn)
    : loaded && !excused && c.standing_state === "checked" && unmatchedStanding.length > 0 && c.done_percent !== undefined && c.done_percent >= 0 && c.done_percent < 100
      ? c.done_percent
      : null;
  const canUseOffer = held === "" || job.canReplace(hwObj, "check_homework");
  const seenRaw = job.typed.get("offer_seen");
  const seenOffer = seenRaw ? (JSON.parse(seenRaw) as { rule: string; value: Record<string, unknown>; reason: string; blind: boolean }) : null;
  const revealed = job.typed.get("revealed") === "all_done_a";
  const liveOffer = loaded && canUseOffer && !checked && !excused ? job.desk.offerFor(hwObj) : null;
  const rawOffer = canUseOffer ? (seenOffer ?? liveOffer) : null;
  // The grade is his own word: whatever the service says of hiding, what the code had thought is not shown before he has pressed.
  const offer = rawOffer && loaded && !checked && !excused ? { ...rawOffer, blind: !revealed } : null;
  const hasOffer = offer !== null && offer.rule.startsWith("all_done_a@");
  const stoppedRule = loaded && !checked && !excused ? job.desk.stopped.find((x) => x.rule === "all_done_a" || x.rule.startsWith("all_done_a@")) : undefined;
  return {
    hwKey, hwObj, c, loaded, tabs, tornSet, torn, hasTornEdit, excused, checked,
    unmatchedStanding, unmatchedTornSet, unmatchedTorn, totalParts, totalTorn, held, excuse,
    known, share, offer, hasOffer, stoppedRule,
  };
}

const sawOf = (job: OpenJob, hwObj: string): Record<string, string> => {
  const fromAnswer = job.answer?.saw?.[hwObj];
  return { [hwObj]: fromAnswer !== undefined ? fromAnswer : job.desk.revisionOf(hwObj) };
};

/** What the rack said holds until his next press. */
const forget = (job: OpenJob): void => { for (const k of ["taken_back", "excuse"]) job.typed.delete(k); };

/** Gives the tap back, "" when nothing was given. For six seconds the frame keeps it here, so that it can be taken back whole (R92). */
function submitCheck(job: OpenJob, grade: string, allDone: boolean, notDone: string[], donePercent: number, whyOverride?: { was: string; now: string; wasShare?: number; nowShare?: number }): string {
  const s = stateOf(job);
  if (!s.loaded || (s.held !== "" && !job.canReplace(s.hwObj, "check_homework"))) return "";
  const press: Record<string, unknown> = {
    do: "check_homework",
    homework: s.hwKey,
    all_done: allDone,
    not_done: notDone,
    done_percent: donePercent,
    grade,
    blind: s.hasOffer ? s.offer!.blind : false,
    ...(s.hasOffer ? { rule: s.offer!.rule, proposed: { ...s.offer!.value } } : {}),
    saw: sawOf(job, s.hwObj),
  };
  if (s.hasOffer && !job.typed.has("offer_seen")) {
    job.typed.set("offer_seen", JSON.stringify({ rule: s.offer!.rule, value: { ...s.offer!.value }, reason: s.offer!.reason, blind: false }));
  }
  // Told only where it was another one than his: from then on he has seen it.
  if (s.hasOffer && Object.entries(s.offer!.value).some(([k, v]) => press[k] !== v)) job.typed.set("revealed", "all_done_a");
  forget(job);
  const carried = Object.keys(job.edits);
  let tap = "";
  if (s.checked) {
    const was = whyOverride?.was ?? (s.excuse ? "hw_excuse" : s.c?.standing_state === "excused" ? "excused" : gradeWord(s.c?.standing_grade));
    const now = whyOverride?.now ?? gradeWord(grade);
    tap = job.give(press, {
      is: "correction", was, now,
      ...(whyOverride?.wasShare !== undefined ? { wasShare: whyOverride.wasShare } : {}),
      ...(whyOverride?.nowShare !== undefined ? { nowShare: whyOverride.nowShare } : {}),
    }, undefined, carried, undefined, { moment: true });
  } else {
    tap = job.give(press, undefined, undefined, carried, undefined, { moment: true });
  }
  job.desk.touch();
  return tap;
}

/** Here, and nothing to show for a reason: the homework is excused, without a grade and without a share. */
function submitExcuse(job: OpenJob, reason: string): void {
  const s = stateOf(job);
  if (!s.loaded || reason === "" || (s.held !== "" && !job.canReplace(s.hwObj, "check_homework"))) return;
  const press = { do: "check_homework", homework: s.hwKey, all_done: false, not_done: [], done_percent: 0, absent_reason: reason, blind: s.hasOffer ? s.offer!.blind : false, ...(s.hasOffer ? { rule: s.offer!.rule, proposed: { ...s.offer!.value } } : {}), saw: sawOf(job, s.hwObj) };
  forget(job); job.typed.delete("excuse_text");
  job.give(press, s.checked ? { is: "correction", was: gradeWord(s.c?.standing_grade), now: "hw_excuse" } : undefined, undefined, Object.keys(job.edits), undefined, { moment: true });
  job.desk.touch();
}

const UNCHECK = "uncheck_homework";
/** What stood when this opening of the tool began, as its first whole draft told it, and the last press of his that was kept, also when the foot has let go of it. */
const BEFORE = new WeakMap<OpenJob, { opened: number; revision: string; tap: string }>(), LAST = new WeakMap<OpenJob, string>();
const lastTap = (job: OpenJob): string => job.tap || (LAST.get(job) ?? "");
function opened(job: OpenJob, s: ReturnType<typeof stateOf>): void {
  if (BEFORE.get(job)?.opened !== job.work.opened && s.loaded && job.ready) BEFORE.set(job, { opened: job.work.opened, revision: job.answer?.saw?.[s.hwObj] ?? "", tap: lastTap(job) });
}
/** The check that stands came after he opened the tool: only then may a blind Ctrl+Z touch what is stored. */
function ownCheck(job: OpenJob, s: ReturnType<typeof stateOf>): boolean {
  const tap = lastTap(job), at = BEFORE.get(job), said = job.desk.said.get(tap), stands = job.answer?.saw?.[s.hwObj];
  // His own press stored it. One that still waited when he opened the tool again is from before, though the store got it after.
  const mine = said?.press.do === "check_homework" && said.answer?.is === "kept" && said.answer.revisions[s.hwObj] === stands;
  if (at?.opened !== job.work.opened) return mine && job.work.opened === 1;
  return stands !== undefined && stands !== at.revision && !(mine && at.tap === tap);
}
/** A stored check, or an excuse, goes back to "not checked", without a reason. */
function uncheck(job: OpenJob, s: ReturnType<typeof stateOf>): void { job.edits = {}; job.give({ do: UNCHECK, homework: s.hwKey, saw: sawOf(job, s.hwObj) }); }

/** For the desk (Ctrl+Z), once nothing waits here any more: the open question, then the lines he changed, then the check of this opening. */
function backOnce(job: OpenJob): boolean {
  const { why } = job.desk, s = stateOf(job);
  if (why?.required && job.ownsTap(why.tap)) { forget(job); job.desk.cancelWhy(); return true; }
  if (!s.loaded || s.held !== "") return false;
  if (s.hasTornEdit) { forget(job); const { torn: _t, not_done: _n, unmatched_torn: _u, ...rest } = job.edits; job.edits = rest; void job.ask(); return true; }
  const own = s.checked && ownCheck(job, s);
  opened(job, s);
  if (!own) return false;
  forget(job); uncheck(job, s);
  return true;
}
/**
 * The key on the stamp and on its imprint. It goes the way of the desk: what still waits here goes back whole, what is stored by a press of its own.
 * A check from before this opening goes back only by this key, which then says so.
 */
export function takeBack(o: OpenJob): void {
  const s = stateOf(o), inHand = o.said?.how === "waiting" && o.said.press.do === "check_homework" && o.desk.why?.tap !== o.tap;
  if (s.loaded && s.held === "" && s.checked && !s.hasTornEdit && !ownCheck(o, s)) { forget(o); uncheck(o, s); }
  else { forget(o); o.desk.takeBack(); }
  if (inHand && o.said === undefined) o.typed.set("taken_back", "yes");
  o.desk.touch();
}

/**
 * What lies on the paper where he stamps: `given` is marked and not stored, `stands` is what the store holds, `lifted` was taken back.
 * Never one for the other.
 */
interface Seal { is: "blank" | "empty" | "given" | "stands" | "lifted"; grade: string; /** Instead of a grade: why he has nothing to show. */ excuse?: string; fresh?: boolean; leaving?: boolean }
function sealOf(job: OpenJob, s: ReturnType<typeof stateOf>): Seal {
  const said = job.said, asks = job.desk.why?.required === true && job.ownsTap(job.desk.why.tap), waits = !asks && (said?.how === "waiting" || said?.how === "asking");
  const mine = said?.press.do === "check_homework" ? said.press : undefined, back = said?.press.do === UNCHECK;
  if (mine && waits) return { is: "given", grade: mine.grade ?? "", excuse: mine.absent_reason ?? "" };
  // Kept, and the draft is not read anew yet: the store holds his word already.
  if (said?.how === "kept" && s.held !== "") return mine ? { is: "stands", grade: mine.grade ?? "", excuse: mine.absent_reason ?? "", fresh: true } : { is: "lifted", grade: "" };
  if (!s.loaded) return { is: "blank", grade: "" };
  if (s.checked) return { is: "stands", grade: s.c?.standing_grade ?? "", excuse: s.excuse, leaving: back && waits, fresh: said?.how === "kept" && job.desk.clock() - job.work.until < 600 };
  return { is: job.typed.get("taken_back") === "yes" || (back && said?.how === "kept") ? "lifted" : "empty", grade: "" };
}
/**
 * What is sent is seen. A grade on lines he never touched says "all brought", 미숙제 says "none": from the press on, until the draft is read
 * anew, the lines and the share are drawn as his press has them.
 */
function asSent(job: OpenJob, s: ReturnType<typeof stateOf>): ReturnType<typeof stateOf> {
  const said = job.said, p = said?.press.do === "check_homework" ? said.press : undefined;
  if (!p || !s.loaded || !(said!.how === "waiting" || said!.how === "asking" || (said!.how === "kept" && s.held !== ""))) return s;
  if (p.absent_reason !== undefined) return { ...s, torn: [], tornSet: new Set(), unmatchedTorn: [], unmatchedTornSet: new Set(), known: false, share: null };
  // His own edits name the lines by place; two equal lines cannot be told apart by their words.
  const allTotal = s.tabs.length + s.unmatchedStanding.length;
  const torn = s.hasTornEdit ? s.torn : p.not_done.length === 0 ? [] : p.not_done.length >= allTotal ? s.tabs.map((t) => t.index) : s.torn;
  const unmatchedTorn = s.hasTornEdit ? s.unmatchedTorn : p.not_done.length === 0 ? [] : p.not_done.length >= allTotal ? s.unmatchedStanding.map((_, i) => i) : s.unmatchedTorn;
  return { ...s, torn, tornSet: new Set(torn), unmatchedTorn, unmatchedTornSet: new Set(unmatchedTorn), totalParts: allTotal, totalTorn: torn.length + unmatchedTorn.length, known: true, share: allTotal > 0 ? p.done_percent : null };
}
/** The share that the store holds, whatever he has torn or stamped since; null where the draft does not tell it. `s`: the state itself, never `asSent`. */
function storedShare(job: OpenJob, s: ReturnType<typeof stateOf>): number | null {
  const p = job.said?.how === "kept" && s.held !== "" && job.said.press.do === "check_homework" ? job.said.press : undefined;
  if (p) return p.absent_reason !== undefined || s.tabs.length === 0 ? null : p.done_percent;
  if (s.c?.standing_state !== "checked" || s.tabs.length === 0) return null;
  return s.unmatchedStanding.length > 0 ? (s.hasTornEdit ? null : s.share) : shareDone(s.tabs.length, s.c.standing_not_done?.length ?? 0);
}

/** The next pupil whose homework lies there unchecked, in the order of the board. */
function nextOne(job: OpenJob): { name: string; go: () => void } | null {
  const { desk } = job, all = desk.pupils(), at = all.findIndex((p) => p.key === job.pupil), day = desk.board?.day ?? "";
  for (const p of [...all.slice(at + 1), ...all.slice(0, Math.max(0, at))]) {
    const row = waitingFor(desk, face, p)[0];
    if (row) return { name: p.name, go: () => { void desk.openJob(face.kind, p.key, face.input(p, row, day)); if (desk.sheet?.is === "job" && desk.sheet.job !== job) RESTS.set(desk.sheet.job, 0); } };
  }
  return null;
}

/** The place where he stamps. On the stamp and in its imprint stands all that is kept: the grade, and how much was brought. */
function place(job: OpenJob, s: ReturnType<typeof stateOf>, x: Seal, loose: boolean, n: number | null): Node0 {
  const { desk } = job, w = (code: string): string => desk.word(code), share = n !== null && h("small", { class: "hw-part" }, desk.word("hw_seal_share", { n }).replace(/ (?=\S+ %)/, "\n").replace(" %", "\xa0%")), own = gradeSlipKey(x.grade), letter = x.excuse ? w("hw_excuse") : x.grade === "" ? "" : knows(own) ? w(own) : own;
  // What the key takes back is said on it: the stamp in his hand or of just now, the lines he has changed, or a check from before.
  const way = x.is === "stands" && loose ? "hw_back_lines" : x.is === "stands" && !s.held && !ownCheck(job, s) ? "hw_uncheck" : "hw_take_back";
  const wide = x.grade === "0" ? " wide" : "", back = h("span", { class: "hw-back" }, icon("M9 6L4 11l5 5M4 11h10a5 5 0 0 1 0 10h-3"), w(way));
  // An excuse is a slip of paper, not a stamp: no ink, no ring, and why in his words.
  const slip = x.excuse && h("span", { class: "hw-slip" }, h("b", null, letter), h("small", null, reasonText(job, x.excuse)), x.is === "given" && h("small", null, w(s.held === "kept_offline_wait" ? "hw_here_only" : "hw_not_stored")));
  if (x.is === "stands") return h("button", { key: "stands", type: "button", class: ["hw-place stands", x.fresh && "fresh", x.leaving && "leaving", loose && "loose"].filter(Boolean).join(" "), "data-press": "hw:take-back", "aria-disabled": s.held ? "true" : undefined, "aria-label": `${w("hw_standing")}: ${letter || w("checked")}${n === null ? "" : `, ${desk.word("hw_tabs_share", { n })}`}. ${s.held ? w(s.held) : w(way)}`, press: () => { if (!s.held) takeBack(job); } },
    slip || h("span", { class: `hw-seal${wide}` }, h("b", null, letter || w("checked")), share), x.leaving ? h("span", { class: "hw-back" }, w("hw_going_back")) : back);
  if (x.is === "given") {
    const top = slip || h("span", { class: `hw-top${wide}` }, h("b", null, letter), share, h("small", null, w(s.held === "kept_offline_wait" ? "hw_here_only" : "hw_not_stored")));
    return desk.outbox.inMoment(job.tap) ? h("button", { key: "given", type: "button", class: "hw-place given", "data-press": "hw:take-back", "aria-label": `${letter}. ${w("hw_not_stored")}. ${w("hw_take_back")}`, press: () => takeBack(job) }, top, back) : h("div", { key: "given", class: "hw-place given" }, top);
  }
  return h("div", { key: "empty", class: `hw-place ${x.is}` }, h("span", { class: "hw-ring" }, x.is !== "blank" && h("small", null, w(x.is === "lifted" ? "hw_lifted" : "hw_not_yet"))));
}

function drawHomework(job: OpenJob): Child {
  const { desk } = job, w = (code: string, fill?: Record<string, string | number>): string => desk.word(code, fill);
  const raw = stateOf(job), s = asSent(job, raw), c = s.c, seal = sealOf(job, raw), resting = rests(job, s.loaded);
  const waitingForWhy = desk.why?.required === true && job.ownsTap(desk.why.tap);
  const heldBlocks = s.held !== "" && !job.canReplace(s.hwObj, "check_homework");
  const blocked = !s.loaded || heldBlocks;
  const tabBlocked = !s.loaded || (heldBlocks && !waitingForWhy);
  const tabOffLabel = (name: string): string | undefined => (heldBlocks && !waitingForWhy ? `${name}. ${w(s.held)}` : undefined);
  const revealed = job.typed.get("revealed") === "all_done_a";
  // He has changed lines and stamped nothing since: that is on this page only.
  const loose = s.loaded && s.held === "" && s.hasTornEdit;
  opened(job, raw);

  // The red is what the store holds. What he has torn or stamped since lies beside it in yellow, the colour of all that is not stored.
  const share = seal.is === "given" ? s.share : seal.is === "stands" ? storedShare(job, raw) : null, asked = waitingForWhy && job.said?.press.do === "check_homework" ? job.said.press : undefined;
  const gradeName = (code: string): string => { const k = gradeSlipKey(code); return knows(k) ? w(k) : k; };
  const now = seal.is === "stands" && (loose || asked) && h("p", { key: "now", class: "hw-now", role: "status" }, asked && h("b", null, asked.absent_reason !== undefined ? w("hw_excuse") : gradeName(asked.grade ?? "")), s.share !== null && h("span", null, w("hw_tabs_share", { n: s.share }).replace(" %", "\xa0%")), h("small", null, w("hw_not_stored")));
  // His to give, and said: a grade for a homework of which nothing was brought.
  const odd = asked ? (s.share === 0 ? asked.grade ?? "" : "") : share === 0 && !loose ? seal.grade : "", none = odd !== "" && odd !== "0" && h("p", { key: "none", class: "hw-none" }, w("hw_none_brought", { grade: gradeName(odd) }));

  // Taken back in the store, and the record of the day still tells it: said where he pressed.
  const record = job.said?.press.do === UNCHECK && job.said.answer?.is === "kept" ? job.said.answer.note ?? "" : "";
  const absent = s.excused && !s.excuse && !seal.excuse;
  const headFacts: Node0 = h("div", { key: "head", class: "hw-head", "data-n": 0 },
    h("div", { class: "hw-facts" }, s.loaded && c?.due && h("p", { class: "hw-due" }, h("b", null, w("hw_due")), ` ${c.due}`),
      // Said where he pressed, in the room of the plain facts.
      record ? h("p", { key: "record", class: "hw-word", role: "status" }, w(record)) : now || none ? [now, none] : s.loaded && [h("p", null, c?.item_count == null ? w("not_known") : w("hw_items_n", { n: c.item_count })),
      h("p", null, w("hw_free_days_n", { n: c?.free_days ?? 0 })),
      h("p", null, w("hw_open_today_n", { n: c?.open_today ?? 0 }))]),
    absent ? h("div", { key: "excused", class: "hw-place excused" }, h("span", { class: "hw-seal wide" }, h("b", null, w("excused")))) : place(job, s, seal, loose, share));

  const excusedSheet: Node0 = h("div", { key: "excused", class: "hw-excused", "data-n": 1 },
    c?.absent_reason && h("p", null, h("b", null, reasonText(job, c.absent_reason))),
    h("p", null, w("hw_excused_note")));

  const toggleLine = (picked: number[], pickedUnmatched: number[]): void => {
    forget(job); job.typed.delete("own_lines");
    const hasUnmatched = s.unmatchedStanding.length > 0;
    const lineEdits = hasUnmatched ? { torn: picked, unmatched_torn: pickedUnmatched } : { torn: picked };
    const notDone = [...picked.map((idx) => s.tabs[idx]!.text), ...pickedUnmatched.map((idx) => s.unmatchedStanding[idx]!)];
    const total = s.tabs.length + s.unmatchedStanding.length;
    if (waitingForWhy && desk.why) {
      // A line put back is no longer "Not done": the stamp is off again, and the lines are as he has them.
      if (asked?.grade === "0" && notDone.length < total) { desk.cancelWhy(); job.tap = ""; job.edits = { ...job.edits, ...lineEdits }; job.stopped = ""; desk.touch(); return; }
      const pct = shareDone(total, notDone.length);
      const pendingGrade = String((desk.said.get(desk.why.tap)?.press as { grade?: string } | undefined)?.grade ?? "4");
      job.edits = { ...job.edits, ...lineEdits };
      job.updateHoldEdits(desk.why.tap, Object.keys(job.edits));
      desk.updateWhyPress(
        desk.why.tap,
        { all_done: notDone.length === 0, not_done: notDone, done_percent: pct },
        { now: gradeSlipKey(pendingGrade), nowShare: pct },
      );
      return;
    }
    // Stamped, and still in his hand: the stamp stays with the lines as they are now. "Not done" and a reason speak of no single line, so there it is off again.
    const inHand = seal.is === "given" && job.said?.press.do === "check_homework" ? job.said.press : undefined;
    if (inHand && inHand.absent_reason === undefined && (inHand.grade !== "0" || notDone.length === total)) {
      job.edits = { ...job.edits, ...lineEdits };
      submitCheck(job, inHand.grade ?? "", notDone.length === 0, notDone, shareDone(total, notDone.length));
      return;
    }
    if (inHand && !job.takeBack()) { desk.touch(); return; }
    // The foot speaks of his last press: "Kept" must not stand beside lines that are not (evaluation, fault 1).
    if (job.said?.how === "kept") { LAST.set(job, job.tap); job.tap = ""; }
    // On a check that stands the draft would only ask why he corrects, before he has stamped anything: the lines are counted here.
    if (s.checked) { job.edits = { ...job.edits, ...lineEdits }; job.stopped = ""; desk.touch(); } else job.set(lineEdits);
  };

  const tabsSheet: Node0 = h("div", { key: "tabs", class: "hw-tabs", "data-n": 1 },
    s.tabs.length === 0
      ? s.loaded && s.unmatchedStanding.length === 0 && h("p", null, w("hw_no_tabs"))
      : h("ul", { key: "now", class: "hw-strip" }, s.tabs.map((tab) => {
        const torn = s.tornSet.has(tab.index);
        const meta = (torn ? w("hw_torn_label") : s.known ? w("hw_tab_done") : "").replace(/ (?=\S+$)/, "\xa0"), unit = tab.unit_title && !tab.text.includes(tab.unit_title) ? tab.unit_title : "";
        // Solving is the usual way and is not said; every other way is, also where the line is cut short.
        const how = tab.hows.join() === "solve" ? "" : tab.hows.map((x) => w(HOW_WORD[x])).join("·");
        return h("li", { key: `tab:${tab.index}` },
          h("button", {
            type: "button",
            class: torn ? "hw-tab torn" : "hw-tab",
            "data-press": `tab:${tab.index}`,
            "aria-pressed": String(torn),
            "aria-disabled": tabBlocked ? "true" : undefined,
            "aria-label": tabOffLabel(tab.text),
            press: () => {
              if (resting) { tooEarly(job); return; }
              if (tabBlocked) return;
              const next = new Set(s.tornSet);
              if (next.has(tab.index)) next.delete(tab.index); else next.add(tab.index);
              toggleLine([...next].sort((a, b) => a - b), s.unmatchedTorn);
            },
          },
          h("span", { class: "hw-tab-text" }, tab.text, unit && h("small", null, ` · ${unit}`)),
          how !== "" && h("small", { class: "hw-how" }, how),
          // Its room is there from the start, so that no line grows under his finger.
          h("small", { class: "hw-tab-meta" }, meta),
          h("i", { class: "hw-grip", "aria-hidden": "true" })));
      })),
    s.unmatchedStanding.length > 0 && h("ul", { key: "old", class: "hw-strip" }, s.unmatchedStanding.map((line, i) => {
      const torn = s.unmatchedTornSet.has(i);
      const meta = (torn ? w("hw_torn_label") : s.known ? w("hw_tab_done") : "").replace(/ (?=\S+$)/, "\xa0");
      return h("li", { key: `u:${i}` },
        h("button", {
          type: "button",
          class: torn ? "hw-tab torn" : "hw-tab",
          "data-press": `unmatched:${i}`,
          "aria-pressed": String(torn),
          "aria-disabled": tabBlocked ? "true" : undefined,
          "aria-label": tabOffLabel(line),
          press: () => {
            if (resting) { tooEarly(job); return; }
            if (tabBlocked) return;
            const next = new Set(s.unmatchedTornSet);
            if (next.has(i)) next.delete(i); else next.add(i);
            toggleLine(s.torn, [...next].sort((a, b) => a - b));
          },
        },
        h("span", { class: "hw-tab-text" }, line),
        h("small", { class: "hw-tab-meta" }, meta),
        h("i", { class: "hw-grip", "aria-hidden": "true" })));
    })));

  const stamp = ([code, label]: readonly [string, string]): Node0 => {
    // All stamps look alike: none is lit or named for him before he presses.
    const stands = (seal.is === "given" || (seal.is === "stands" && !loose)) && !seal.excuse && seal.grade === code, name = code === "0" ? w("hw_grade_0") : label, off = resting ? w("hw_rests") : heldBlocks ? w(s.held) : stands ? w("hw_this_now") : "";
    return h("button", {
          key: code,
          type: "button",
          class: ["hw-stamp", code === "0" && "none", stands && "stands"].filter(Boolean).join(" "),
          "data-press": `grade:${code}`,
          "aria-disabled": blocked || stands || resting ? "true" : undefined,
          "aria-label": off ? `${name}. ${off}` : undefined,
          press: () => {
            if (resting) { tooEarly(job); return; }
            if (blocked || stands) return;
            // "Not done" (미숙제) always means every line, 0 %, all_done false. All lines go out with the stamp, and it lies in his hand for six
            // seconds, so that he sees it before it is stored. The lines he had torn himself are kept for the next grade.
            if (code === "0") {
              const every = s.tabs.map((t) => t.index), everyUnmatched = s.unmatchedStanding.map((_, i) => i);
              const allLines = [...s.tabs.map((t) => t.text), ...s.unmatchedStanding];
              const some = s.totalTorn > 0 && s.totalTorn < allLines.length;
              if (some) job.typed.set("own_lines", JSON.stringify({ torn: s.torn, unmatched: s.unmatchedTorn })); else job.typed.delete("own_lines");
              const tap = submitCheck(job, code, false, allLines, 0);
              // Given first, so that the frame keeps how the lines lay before this press.
              if (some && tap) { job.edits = { ...job.edits, torn: every, unmatched_torn: everyUnmatched }; job.updateHoldEdits(tap, Object.keys(job.edits)); desk.touch(); }
              return;
            }
            // Standing "Not done" with every line missing: first lay all lines whole, show the share, and let the slip follow.
            const resetFromNotDone = code !== "0" && !s.hasTornEdit && c?.standing_state === "checked" && c.standing_grade === "0" && s.tabs.length > 0 && s.torn.length === s.tabs.length && s.unmatchedStanding.length === 0;
            if (resetFromNotDone) {
              const pct = shareDone(s.tabs.length, 0);
              // Give first so the frame keeps what stood before this press; then apply `torn: []` as edits it brought.
              const tap = submitCheck(job, code, true, [], pct, { was: gradeSlipKey("0"), wasShare: 0, now: gradeSlipKey(code), nowShare: pct });
              if (tap) {
                job.edits = { ...job.edits, torn: [] };
                job.updateHoldEdits(tap, Object.keys(job.edits));
                job.desk.touch();
              }
              return;
            }
            // The lines as he has them: those that only "Not done" took out, or a reason laid whole, go back with it.
            const kept = job.typed.get("own_lines"), missingAll = seal.is === "given" && seal.grade === "0", own = kept !== undefined && missingAll;
            const parsedOwn = own ? (JSON.parse(kept) as { torn: number[]; unmatched: number[] }) : null;
            const picked = parsedOwn ? parsedOwn.torn : (missingAll && !raw.hasTornEdit) || (seal.is === "given" && seal.excuse) ? raw.torn : s.torn;
            const pickedUnmatched = parsedOwn ? parsedOwn.unmatched : (missingAll && !raw.hasTornEdit) || (seal.is === "given" && seal.excuse) ? raw.unmatchedTorn : s.unmatchedTorn;
            const notDone = [...picked.map((idx) => s.tabs[idx]!.text), ...pickedUnmatched.map((idx) => s.unmatchedStanding[idx]!)];
            const total = s.tabs.length + s.unmatchedStanding.length;
            const tap = submitCheck(job, code, notDone.length === 0, notDone, shareDone(total, notDone.length));
            if (own && tap) { job.typed.delete("own_lines"); job.edits = { ...job.edits, torn: picked, unmatched_torn: pickedUnmatched }; job.updateHoldEdits(tap, Object.keys(job.edits)); desk.touch(); }
          },
        }, code !== "0" && h("i", { class: "hw-knob", "aria-hidden": "true" }), h("span", { class: "hw-foot" }, h("b", null, code === "0" ? w("hw_grade_0") : label)));
  };
  // Words, always in the same room, so that no key moves when they change.
  const note = (): Child => {
    if (s.stoppedRule) return [h("b", null, w("rule_stopped")), ` ${knows(s.stoppedRule.fault) ? w(s.stoppedRule.fault) : s.stoppedRule.fault}`];
    const share = s.share !== null && h("b", { class: "hw-share" }, w("hw_tabs_share", { n: s.share }).replace(" %", "\xa0%"));
    if (loose && seal.is === "stands") return w("hw_stamp_to_keep");
    if (loose) return [share, ` · ${w("hw_stamp_to_keep")}`];
    // One quiet word, after his press, and only while his grade is another one than the code had thought.
    if (seal.is === "given" || seal.is === "stands") return revealed && !seal.excuse && (seal.grade !== "4" || s.totalTorn > 0) ? [share, share && " · ", w("hw_revealed", { what: w("all_done_a_key") })] : share;
    // Said before the press where there is room for it: a line left whole counts as brought.
    return share || (s.loaded && seal.is === "empty" && s.tabs.length > 0 && w("hw_whole_counts"));
  };
  // Stamped: the way on lies under the same thumb, to the next book or back to the board. It does not wait for the store.
  const stamped = (seal.is === "stands" || seal.is === "given") && !seal.leaving && !loose && !waitingForWhy, next = stamped ? nextOne(job) : null;
  // Quiet, flat and beside "Not done": it opens the reasons and stores nothing by itself.
  const excuseKey: Node0 = h("button", { key: "excuse", type: "button", class: seal.excuse ? "hw-excuse stands" : "hw-excuse", "data-press": "hw:excuse", "aria-disabled": blocked || resting || seal.excuse ? "true" : undefined, "aria-label": resting || heldBlocks ? `${w("hw_excuse")}. ${w(resting ? "hw_rests" : s.held)}` : undefined, press: () => { if (resting) { tooEarly(job); return; } if (blocked || seal.excuse) return; job.typed.set("excuse", "open"); desk.touch(); } }, h("span", null, w("hw_excuse")));
  const typed = (job.typed.get("excuse_text") ?? "").trim();
  const reasons: Node0 = h("div", { key: "reasons", class: "hw-rack hw-reasons", role: "group", "aria-label": w("hw_excuse") },
    h("div", { key: "over", class: "hw-over" }, h("p", { class: "hw-note" }, h("b", null, w("hw_excuse")), ` ${w("hw_excuse_means")}`), h("button", { type: "button", class: "hw-excuse", "data-press": "excuse:close", press: () => { job.typed.delete("excuse"); desk.touch(); } }, h("span", null, w("never_mind")))),
    h("div", { key: "four", class: "hw-four" }, EXCUSES.map((r) => h("button", { key: r, type: "button", class: "hw-excuse", "data-press": `excuse:${r}`, press: () => submitExcuse(job, w(r)) }, h("span", null, w(r))))),
    h("div", { key: "own", class: "hw-own" }, h("input", { type: "text", autocomplete: "off", maxlength: 120, "data-field": "excuse_text", "aria-label": w("hw_why_own"), placeholder: w("hw_why_own"), value: job.typed.get("excuse_text") ?? "", input: (v) => { job.typed.set("excuse_text", v); desk.touch(); } }),
      h("button", { type: "button", class: "yellow", "data-press": "excuse:own", "aria-disabled": typed === "" ? "true" : undefined, press: () => { if (typed !== "") submitExcuse(job, typed); } }, h("span", { class: "face" }, w("keep")))));
  const rack: Node0 = h("div", { key: "rack", class: resting ? "hw-rack rests" : "hw-rack", role: "group", "aria-label": w("hw_grades") },
    h("div", { key: "over", class: "hw-over" }, stamp(HOMEWORK_GRADES[0]), excuseKey,
      h("p", { key: "note", class: "hw-note" }, note()),
      s.stoppedRule && !stamped && !resting && h("button", { key: "start", type: "button", class: "yellow", "data-press": "hw:start-rule", press: () => desk.startRule(s.stoppedRule!) }, h("span", { class: "face" }, w("start_rule"))),
      stamped && h("button", { key: "on", type: "button", class: "yellow hw-on", "data-press": next ? "hw:next" : "hw:close", press: next ? next.go : () => desk.show(null) }, h("span", { class: "face" }, next ? w("hw_next", { who: next.name }) : w("close")))),
    h("div", { key: "stamps", class: "hw-stamps" }, HOMEWORK_GRADES.slice(1).map(stamp)));

  return absent ? h("article", { key: "paper", class: "sheet hw-paper" }, headFacts, excusedSheet) : [h("article", { key: "paper", class: "sheet hw-paper" }, headFacts, tabsSheet), job.typed.get("excuse") === "open" && !blocked && !resting ? reasons : rack];
}

/** The reading of this pupil that the view was last asked for: each one is asked for once, whatever the answer says of it. */
const HEARD = new WeakMap<OpenJob, string>();
/** A reading has ended, perhaps with nothing new: what stands beside the lines is from an older time then, so the view is asked for anew. His edits go with it as they are. */
function heard(job: OpenJob): void {
  const r = job.desk.resultsOf(job.pupil), of = r && `${r.at}|${r.code}`, e = job.beside?.["evidence"] as { as_of?: string | null; failed?: string } | undefined;
  if (!of || HEARD.get(job) === of) return;
  HEARD.set(job, of);
  if (!e || (e.as_of ?? "") !== r.at || (e.failed ?? "") !== r.code) void job.ask();
}

const face: Face = {
  kind: "homework_check",
  heard,
  waits: (r, day) => r.part === "homework" && r.state === "given" && (!r.day || !day || r.day <= day),
  pressWord: (p) => (typeof p["absent_reason"] === "string" ? "hw_excuse" : typeof p["grade"] === "string" ? gradeWord(p["grade"]) : undefined),
  input: (p, row, day) => {
    if (row && p && (!row.day || row.day <= day)) return { student: p.key, homework: row.key, day };
    const hw = p?.checked || p?.excused;
    return p && hw ? { student: p.key, homework: hw, day } : null;
  },
  draw: drawHomework,
  atOnce: true,
  unfinished: (job) => (job.edits["torn"] !== undefined && job.said?.how !== "kept" && job.said?.how !== "waiting" ? "not_saved" : null),
  takeBack: backOnce,
};

export default face;
