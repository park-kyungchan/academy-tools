/**
 * The face of `pupil_card` (R86, R87 of jobs.md): the corner of the desk where a pupil's things lie (IDEAS.md, "The pupil's card").
 * His books lie on each other and show the edge of their pages, grey as far as he has worked; what is excepted for him sticks to them as a
 * flag; his name hangs on the rail of his lesson part. What has just come lies at the front, under the thumb: a new book in its film, or a
 * pupil in the hand. "The same pupil?" lies as far from the thumb as it can, and is no yellow key. `model(job)` knows all of it; this draws.
 */
import { h, type Child, type Node0 } from "../dom.ts";
import type { Face } from "../frame.ts";
import type { OpenJob } from "../job.ts";
import { WEEKDAYS } from "../../contract/vocabulary.ts";
import { reading } from "../views/reading.ts";
import { daysText, model, type EnrollmentModel, type KeyModel, type PupilCardModel, type RosterRowModel, type SamePupilPromptModel } from "./model/pupil-card.ts";

/** So many loose names are looked over at a glance; more are found by typing. */
const LOOSE = 8;

/** A key: its word is the first plain span, and why it is off is said on it and to whoever hears the page. */
function key(k: KeyModel, kind: "yellow" | "quiet" | "chip" | "seal" | "back", more: Child = null, say = true): Node0 {
  return h("button", { key: k.press, type: "button", class: `pc-${kind}${kind === "yellow" ? " yellow" : ""}${k.active ? " on" : ""}`, "data-press": k.press, "aria-pressed": k.active === undefined ? undefined : String(k.active), "aria-disabled": k.off ? "true" : undefined, "aria-label": k.offWord ? `${k.word}. ${k.offWord}` : undefined, press: k.go },
    h("span", { class: "face" }, h("span", null, k.word), more, say && k.offWord ? h("small", null, k.offWord) : null));
}
const field = (m: PupilCardModel, name: string, label: string, value: string, more: Record<string, unknown> = {}): Node0 =>
  h("label", { key: name, class: name === "book_title" ? "pc-field long" : "pc-field" }, h("span", null, label), h("input", { type: "text", autocomplete: "off", "data-field": name, value, input: (v) => m.setText(name, v), ...more }));
/** The seven days as they stand in a timetable; his are raised. */
const week = (keys: readonly KeyModel[]): Node0 => h("div", { key: "week", class: "pc-week" }, keys.map((k) => key(k, "chip", null, false)));
/** A change of what only this page knows. */
const flip = (job: OpenJob, what: string): void => { job.typed.set(what, job.typed.get(what) === "yes" ? "" : "yes"); job.desk.touch(); };
const own = (press: string, word: string, go: () => void, active?: boolean): KeyModel => ({ press, word, go, ...(active === undefined ? {} : { active }) });

// ---- What the lessons stand on ------------------------------------------------------------------------------------

/** His books, the newest on top, as they lie on a desk. */
function pile(m: PupilCardModel): Node0 {
  const order = [...m.books].sort((a, b) => Number(b.state === "in_use") - Number(a.state === "in_use")), first = order.find((b) => b.state === "in_use");
  const flags = (): Node0 => h("div", { key: "flags", class: "pc-flags" },
    m.exceptions.nextBookQuestions.map((q) => h("div", { key: q.key, class: "pc-loose-flag" }, h("p", null, h("b", null, q.title), " ", h("span", null, q.prompt)), h("div", { class: "pc-row" }, key(q.yesKey, "yellow"), key(q.noKey, "quiet")))),
    m.exceptions.keys.filter((k) => !m.exceptions.nextBookQuestions.some((q) => q.kind === k.kind)).map((k) => h("button", { key: k.press, type: "button", class: k.active ? "pc-flag on" : "pc-flag", "data-press": k.press, "aria-pressed": String(k.active === true), "aria-disabled": k.off ? "true" : undefined, "aria-label": k.offWord ? `${k.word}. ${k.offWord}` : undefined, press: k.go }, h("span", null, k.word), h("small", null, k.stateText))));
  return h("section", { key: "pile", class: "pc-pile", "aria-label": m.booksHeading },
    order.length === 0 && h("p", { key: "none", class: "pc-bare" }, m.noBooksText),
    order.map((b) => [
      h(b.openKey ? "button" : "div", { key: b.key, class: `pc-book ${b.state === "in_use" ? "used" : "past"}`, css: b.worn === null ? {} : { "--worn": b.worn }, ...(b.openKey ? { type: "button", "data-press": b.openKey.press, "aria-expanded": String(b.open), press: b.openKey.go } : {}) },
        h("strong", null, b.title), h("b", { class: "pc-far" }, b.state === "finished" ? b.stateText : b.sectionsText), h("small", null, h(b.openKey ? "u" : "span", null, b.roleText), [" ", b.state === "in_use" ? b.periodText : b.periodText || b.stateText].join("· "))),
      (b.open || b.wrongKey) && h("div", { key: `${b.key}:slip`, class: "pc-row pc-slip" }, b.roles.map((k) => key(k, "chip", null, false)), b.wrongKey && key(b.wrongKey, "quiet")),
      b === first && flags(),
    ]),
    !first && flags());
}

/** His name on the rail: part and days are the keys that change them. A first press makes a draft of it, and only the yellow key keeps it. */
function tag(m: PupilCardModel, job: OpenJob): Node0 {
  const f = m.joinClassForm, w = (code: string): string => job.desk.word(code), last = m.enrollments.at(-1), now = m.enrollments.some((e) => e.active) ? m.enrollments.filter((e) => e.active) : last?.staysKey ? [last] : [], at = now[0], leaving = now.find((e) => e.leaveOpen), draft = f.open && !m.takeInForm.open;
  // "Part 1" beside the key of part 1 says nothing.
  const when = (e: EnrollmentModel): string => [/^(part \d|\d부)$/i.test(e.classLabel) ? "" : e.classLabel, e.futureText || e.periodText, e.untilText].filter(Boolean).join(" · ");
  // In a draft only what he changed is yellow.
  const chip = (k: KeyModel, was: boolean): Node0 => { const x = key(k, "chip", null, false); return draft && Boolean(k.active) !== was ? { ...x, props: { ...x.props, class: `${x.props.class} ${k.active ? "new" : "gone"}` } } : x; };
  const act = (date: Node0, go: KeyModel, back: KeyModel): Node0 => h("div", { key: "act", class: "pc-row pc-act" }, date, key(back, "quiet"), key(go, "yellow"));
  // In its six seconds the key that he pressed is the key that takes it back, at the same place.
  const rests = leaving?.takeBackKey ? h("div", { key: "act", class: "pc-row pc-act" }, h("p", { class: "pc-note" }, leaving.leaveNowKey.word), key(leaving.takeBackKey, "back")) : null;
  return h("section", { key: "tag", class: ["pc-tag", at?.untilText && "ends"].filter(Boolean).join(" "), "aria-label": m.classHeading },
    h("div", { key: "head", class: "pc-row pc-head" }, f.parts.map((k, i) => chip(k, at?.part === i + 1)), h("p", { class: "pc-when" }, at ? when(at) : m.noEnrollmentsText),
      !draft && !leaving && now.map((e) => e.staysKey ? key(e.staysKey, "quiet") : key(now.length > 1 ? { ...e.leaveKey, word: `${e.leaveKey.word}: ${e.partText}` } : e.leaveKey, "quiet"))),
    now.slice(1).map((e) => h("p", { key: e.key }, [e.partText, e.weekdaysText, when(e)].filter(Boolean).join(" · "))),
    h("div", { key: "week", class: "pc-week" }, f.dayKeys.map((k, i) => chip(k, at?.weekdays.includes(WEEKDAYS[i]!) ?? false))),
    rests ?? (draft ? act(field(m, "from_on", m.labels.classFrom, f.fromOn, { type: "date" }), f.submitKey, { ...f.toggleKey, word: w("pc_leave_as_is") })
      : leaving && act(field(m, "until_on", m.labels.classUntil, leaving.untilOn, { type: "date" }), leaving.leaveNowKey, leaving.stayKey)));
}

// ---- The same pupil? -------------------------------------------------------------------------------------------------

/**
 * Two sheets, ours and that of the LMS. He holds them side by side and agrees to each line that the LMS tells; each one brings the sheets nearer
 * to each other, and only when they touch can the seal be set across the edge. A hand that only knows where "Yes" lies finds nothing there.
 */
function same(m: PupilCardModel, x: SamePupilPromptModel, job: OpenJob): Node0 {
  const w = (code: string, fill?: Record<string, string | number>): string => job.desk.word(code, fill), agreed = x.lines.filter((l) => l.agrees).length, touch = x.yesKey.off === undefined;
  return h("section", { key: `same:${x.studentKey}:${x.lms}`, class: ["pc-same", x.laid && "laid", touch && "touch"].filter(Boolean).join(" "), css: { "--near": touch ? 2 : agreed }, "aria-label": x.title },
    h("h3", null, x.title), !x.laid && h("p", null, w("pc_same_intro")), x.sharedNameNote && h("p", null, h("b", null, x.sharedNameNote)),
    h("div", { key: "sheets", class: "pc-two" }, h("p", { class: "here" }, h("small", null, w("pc_same_here")), h("strong", null, x.studentName)), h("p", { class: "there" }, h("small", null, h("span", null, w("pc_same_there")), " ", h("span", null, w("pc_same_number", { n: x.number }))), h("strong", null, x.candidateName))),
    x.laid && x.lines.map((l) => h("div", { key: l.id, class: ["pc-line", l.agrees && "on", l.differs && "off"].filter(Boolean).join(" ") },
      h("p", { class: "here" }, l.here || w("pc_none_here")), h("p", { class: "there" }, l.there || l.untold), h("div", { class: "pc-band" }, l.compares ? l.keys.map((k) => key(k, "chip", null, false)) : h("p", null, w("pc_same_none"))))),
    h("div", { key: "say", class: "pc-row pc-say" }, x.loadCoursesKey ? key(x.loadCoursesKey, "yellow") : x.takeBackKey ? key(x.takeBackKey, "back", h("small", null, w("pc_going_as", { role: x.yesKey.word }))) : key(x.yesKey, "seal", touch && h("small", null, x.warning)), !x.takeBackKey && key(x.noKey, x.noKey.plain ? "quiet" : "yellow")));
}

// ---- What has just come: at the front edge, under the thumb --------------------------------------------------------------

/** New books in their film. The strip that tears it is the key, and it says as what the book begins. */
function films(m: PupilCardModel, job: OpenJob): Child {
  const w = (code: string, fill?: Record<string, string | number>): string => job.desk.word(code, fill), all = job.typed.get("new_all") === "yes", shown = all ? m.newBooks : m.newBooks.slice(0, 2), more = m.newBooks.length - 2;
  const other = own("book:own-open", m.ownBookForm.toggleKey.word, m.ownBookForm.toggleKey.go);
  return [
    m.openedAfterFinish && h("p", { key: "after", class: "pc-note" }, m.afterFinishText),
    m.newBooks.length > 0 && h("div", { key: "films", class: all ? "pc-films all" : "pc-films" }, shown.map((b) => b.going === "moment" ? h("div", { key: `${b.courseKey}:back`, class: "pc-film torn" }, h("span", { class: "pc-title" }, h("small", null, w("pc_going_as", { role: b.goingAs })), h("strong", null, b.title)), m.takeBackKey && key(m.takeBackKey, "back")) : h("button", {
      key: b.courseKey, type: "button", class: ["pc-film", b.going && "torn", !b.hasEdition && "bare"].filter(Boolean).join(" "), "data-press": b.beginPress, "aria-disabled": b.hasEdition && b.beginKey.off ? "true" : undefined,
      // Its contents are not here: the same press opens the slip for name and page, with the name on it.
      press: b.hasEdition ? b.beginKey.go : () => job.set({ own_book_open: true, book_title: b.title }),
    }, h("span", { class: "pc-title" }, h("small", null, w("pc_new_one")), h("strong", null, b.title)), h("span", { class: "pc-tear" }, b.going ? w({ pressed: "pc_being_kept", here_only: "pc_here_only", kept: "kept" }[b.going]) : b.hasEdition ? b.beginKey.word : w("pc_book_own_open_named")), b.hint && h("small", { class: "pc-hint" }, b.hint)))),
    h("div", { key: "as", class: "pc-row pc-as" }, m.newBooks.some((b) => b.hasEdition) ? m.roleKeys.map((k) => key(k, "chip", null, false)) : h("p", { class: "pc-note" }, m.newBooks.length === 0 && m.noNewBooksText),
      more > 0 && key(own("new:all", all ? w("pc_new_less") : w("pc_new_more", { n: more }), () => flip(job, "new_all")), "quiet"), key(m.ownBookForm.toggleKey.off ? { ...m.ownBookForm.toggleKey } : other, "quiet", null, false)),
  ];
}
function ownBook(m: PupilCardModel, job: OpenJob): Child {
  const f = m.ownBookForm;
  return [h("div", { key: "own", class: "pc-row pc-act" }, field(m, "book_title", m.labels.ownTitle, f.title), field(m, "book_page", m.labels.ownPage, f.page, { inputmode: "numeric", class: "few" })),
    h("div", { key: "roles", class: "pc-row" }, f.roles.map((k) => key(k, "chip", null, false))),
    h("div", { key: "go", class: "pc-row pc-act" }, f.takeBackKey ? key(f.takeBackKey, "back") : [key({ ...f.submitKey, ...(f.submitKey.off === "counts_wrong" ? { offWord: f.error } : {}) }, "yellow"), key({ ...f.toggleKey, word: job.desk.word("never_mind") }, "quiet")])];
}

/** The two rails of the class. At the end of each is a hook; with a pupil in the hand it is the key, and part and days stand on it. */
function rails(m: PupilCardModel, job: OpenJob): Child {
  const f = m.takeInForm, w = (code: string, fill?: Record<string, string | number>): string => job.desk.word(code, fill), more = job.typed.get("pc_more") === "yes";
  return [
    f.open && h("div", { key: "hand", class: "pc-hand" }, f.fromRoster || f.another ? h("strong", { key: "who" }, f.name) : field(m, "pupil_name", m.labels.takeInName, f.name),
      f.cancelKey && key(f.cancelKey, "quiet"), f.another && h("p", { key: "other", class: "pc-note" }, w("pc_another_note"))),
    f.twinQuestion && h("div", { key: "twin", class: "pc-twin" }, h("p", { class: "pc-note" }, f.twinQuestion.text), h("div", { class: "pc-names" }, f.twinQuestion.keys.map((k) => h("button", { key: k.key.press, type: "button", class: "pc-name", "data-press": k.key.press, "aria-label": [k.name, ...k.below, k.key.word].join(". "), press: k.key.go }, h("strong", null, k.name), k.below.map((b) => h("small", null, b))))), key(f.twinQuestion.otherKey, "quiet")),
    f.open && !f.twinQuestion && (f.daysOpen || more) && week(f.dayKeys),
    f.open && more && h("div", { key: "more", class: "pc-row pc-act" }, field(m, "from_on", m.labels.classFrom, f.fromOn, { type: "date" }), field(m, "class_label", m.labels.classLabel, f.classLabel || (f.hooks[0]!.label === f.hooks[1]!.label ? f.hooks[0]!.label : ""))),
    f.hooks.map((x) => h("div", { key: `rail${x.part}`, class: f.open ? "pc-rail open" : "pc-rail" }, h("p", null, h("b", null, w("part_n", { n: x.part })), x.names.length > 0 && h("b", { class: "days" }, x.shared.length > 0 ? daysText(job, x.shared) : w("pc_days_differ")), h("span", null, x.names.join(" · ") || w("pc_nobody"))), f.open && key(x.key, "yellow"))),
    f.open && h("div", { key: "first", class: "pc-row pc-end" }, h("p", { class: "pc-note" }, w("pc_first_day", { day: f.fromText })), key(own("take-in:more", w(more ? "pc_new_less" : "pc_more"), () => flip(job, "pc_more")), "quiet")),
  ];
}

/** Names of the LMS that belong to nobody here, loose on the desk: those who sit in a class today first. */
function loose(m: PupilCardModel, job: OpenJob): Child {
  const w = (code: string, fill?: Record<string, string | number>): string => job.desk.word(code, fill), asked = new Set([...m.samePupilPrompts, ...m.closedQuestions].map((x) => x.lms)), typed = (job.typed.get("find") ?? "").normalize("NFC").trim().toLowerCase();
  const all = m.roster.filter((r) => !asked.has(r.lms)).sort((a, b) => Number(b.classText !== "") - Number(a.classText !== "") || a.name.localeCompare(b.name)), found = all.filter((r) => r.name.normalize("NFC").toLowerCase().includes(typed)), left = found.length - LOOSE;
  const one = (r: RosterRowModel): Node0 => { const held = m.takeInForm.open && m.takeInForm.lms === r.lms; return h("button", { key: r.lms, type: "button", class: held ? "pc-name held" : "pc-name", "data-press": r.selectPress, "aria-pressed": String(held), "aria-disabled": r.selectKey.off ? "true" : undefined, press: r.selectKey.go }, h("strong", null, r.name), h("small", null, r.classText || w("pc_same_number", { n: r.lms.slice(-4) }))); };
  return [
    all.length > LOOSE && h("label", { key: "find", class: "pc-field" }, h("span", null, w("pc_find_name")), h("input", { type: "text", autocomplete: "off", "data-field": "find", value: job.typed.get("find") ?? "", input: (v) => { job.typed.set("find", v); job.desk.touch(); } })),
    h("div", { key: "names", class: "pc-names" }, found.slice(0, LOOSE).map(one), !m.pupil && h("button", { key: "new", type: "button", class: m.takeInForm.open && !m.takeInForm.fromRoster ? "pc-name empty held" : "pc-name empty", "data-press": m.takeInForm.openByNameKey.press, "aria-disabled": m.takeInForm.openByNameKey.off ? "true" : undefined, press: m.takeInForm.openByNameKey.go }, h("strong", null, m.takeInForm.openByNameKey.word))),
    all.length === 0 ? h("p", { key: "none" }, m.rosterEmptyText) : found.length === 0 ? h("p", { key: "nobody" }, w("pc_find_none")) : left > 0 && h("p", { key: "left" }, w("pc_find_more", { n: left })),
  ];
}

function drawPupilCard(job: OpenJob): Child {
  const m = model(job), w = (code: string): string => job.desk.word(code), list = job.typed.get("list") === "yes" || (job.edits["candidate_lms"] ?? "") !== "";
  if (!m.ready) return h("article", { key: "feed", class: "sheet feed", "aria-hidden": "true" }, [1, 2, 3, 4, 5, 6].map(() => h("i", null)));
  const hanging = m.takeInForm.open || !m.pupil, answered = m.refusal?.code === "student_known_already" && m.takeInForm.another;
  return [
    h("article", { key: "desk", class: "sheet pc-desk" },
      m.lmsStatus.retryKey && h("div", { key: "away", class: "pc-row pc-away" }, h("p", null, [m.lmsStatus.rosterError, m.lmsStatus.studentError].filter(Boolean).join(" ")), key(m.lmsStatus.retryKey, "quiet")),
      !m.takeInForm.another && [m.samePupilPrompts.map((x) => same(m, x, job)), m.closedQuestions.map((q) => h("div", { key: `shut:${q.lms}`, class: "pc-row pc-shut" }, h("p", null, q.text), key(q.againKey, "quiet"), key(q.takeInKey, "quiet")))],
      m.pupil && [
        pile(m), tag(m, job),
        reading(job.desk, String(job.input["student"] ?? ""), { id: "card:read-today", press: m.results.read }),
        m.pupil.waitsForList && h("div", { key: "waits", class: "pc-row pc-read" }, h("p", null, h("b", null, m.pupil.waitsText), h("small", null, ` ${w("pc_waits_note")}`)), key(own("roster:find", w(list ? "pc_new_less" : "pc_find_list"), () => flip(job, "list"), list), "quiet")),
      ],
      !m.pupil && h("h3", { key: "from" }, m.rosterHeading),
      (!m.pupil || (m.pupil.waitsForList && list)) && loose(m, job)),
    h("article", { key: "front", class: "sheet pc-front", role: "group" },
      m.refusal && !answered && h("div", { key: "refusal", class: "pc-refusal" }, h("p", null, h("b", null, m.refusal.text), h("small", null, ` ${m.refusal.hint}`)), h("div", { class: "pc-row" }, m.refusal.actions.map((k) => key(k, k.plain ? "quiet" : "yellow")))),
      hanging ? rails(m, job) : m.ownBookForm.open ? ownBook(m, job) : !m.pupil?.waitsForList || m.newBooks.length ? films(m, job) : h("div", { key: "own", class: "pc-row pc-as" }, h("p", { class: "pc-note" }, m.noNewBooksText), key(m.ownBookForm.toggleKey, "quiet"))),
  ];
}

const face: Face = {
  kind: "pupil_card",
  of: "both",
  effects: [],
  waits: () => false,
  input: (p, _row, day) => ({ student: p?.key ?? "", day }),
  draw: drawPupilCard,
  says: (job, is) => (is === "kept" ? model(job).justKeptText || undefined : undefined),
  // Taken in: his own card is the next thing, for his first book.
  next: (job) => {
    const said = job.said, made = said?.press.do === "take_in" && !said.press.student && said.answer?.is === "kept" ? Object.keys(said.answer.revisions).find((k) => k.startsWith("student:"))?.slice(8) : undefined;
    return made ? { word: "pupil_card", go: () => void job.desk.openJob("pupil_card", made, { student: made, day: job.day }) } : null;
  },
};

export default face;
