/**
 * The face of `exam_paper` (R53 to R58, R91): paste-up. The exam is a sheet with a place for each number; under it lie two cuttings, A and B,
 * as they will be printed, and the one that he presses goes to its place. The LMS lies behind a door of its own, because nothing comes back
 * from there. What is true and what may be pressed says `model/exam-paper.ts`; here it is only drawn.
 */
import type { ViewBlock } from "../../contract/messages/api.ts";
import { formatCents, sumCents } from "../../contract/job/parts.ts";
import { h, type Child, type Node0 } from "../dom.ts";
import type { Face } from "../frame.ts";
import type { OpenJob } from "../job.ts";
import { cutAt } from "./model/clinic-cut.ts";
import { actions, arrived, model, NEW_EXAM, type CandidateModel, type ExamModel, type ExamSlotModel } from "./model/exam-paper.ts";

const SIGN = "M13 21H5V3h12v6M9 7h4M21 16a4 4 0 1 1-8 0a4 4 0 0 1 8 0zM17 14v2h1.5";
type W = (code: string, fill?: Record<string, string | number>) => string;
type Act = ReturnType<typeof actions>;
const words = (job: OpenJob): W => (code, fill) => job.desk.word(code, fill);

// ---- The pictures of the items ---------------------------------------------------------------------------------------------

interface Cut { w: number; h: number; at: number }
/** By address: an item never changes. `null` is on its way, `whole` could not be measured and is shown as it is. */
const cuts = new Map<string, Cut | "whole" | null>();
function cutOf(job: OpenJob, src: string): Cut | "whole" | null {
  const had = cuts.get(src);
  if (had !== undefined) return had;
  if (typeof document === "undefined") return "whole";
  cuts.set(src, null);
  const img = new Image(), done = (c: Cut | "whole"): void => { cuts.set(src, c); job.desk.touch(); };
  img.onload = () => {
    try {
      const w = img.naturalWidth || 320, tall = img.naturalHeight || 180, c = document.createElement("canvas"), g = c.getContext("2d", { willReadFrequently: true });
      c.width = w; c.height = tall;
      if (!g) { done("whole"); return; }
      g.drawImage(img, 0, 0, w, tall);
      done({ w, h: tall, at: Math.min(tall, cutAt(g.getImageData(0, 0, w, tall).data, w, tall) + 6) });
    } catch { done("whole"); }
  };
  img.onerror = () => { done("whole"); setTimeout(() => cuts.delete(src), 10_000); };
  img.src = src;
  return null;
}
/** The problem as it prints; the answer below it is there only when he asks for it. */
function clip(job: OpenJob, item: string, label: string, answer = false): Child {
  const src = job.desk.transport.card(item), cut = cutOf(job, src);
  if (cut === null) return h("span", { class: "ep-clip waits" }, h("i", null), h("i", null), h("i", null));
  if (cut === "whole") return h("span", { class: "ep-clip whole" }, h("img", { src, alt: label, decoding: "async" }));
  const part = (cls: string, high: number): Node0 => h("span", { class: "ep-clip " + cls, css: { "--w": cut.w, "--h": Math.max(1, high) } }, h("img", { src, alt: cls === "prints" ? label : "", decoding: "async" }));
  return [part("prints", cut.at), answer && cut.h > cut.at && part("blue", cut.h - cut.at)];
}

const onPhone = (job: OpenJob): boolean => job.desk.kind === "phone";

// ---- Small things ------------------------------------------------------------------------------------------------------------

/** The next pair comes to lie under his finger: a double tap ends sooner than this, his next choice comes later. */
const QUICK_MS = 300;
interface KeyOf { id: string; text: string; go: () => void; off?: string | undefined; small?: string | undefined; pressed?: boolean; label?: string }
const key = (cls: string, k: KeyOf, inside?: Child): Node0 =>
  h("button", { key: "k:" + k.id, type: "button", class: cls, "data-press": k.id, "data-rest": /^(pick|take):/.test(k.id) ? QUICK_MS : undefined, "aria-disabled": k.off ? "true" : undefined, "aria-pressed": k.pressed === undefined ? undefined : String(k.pressed), "aria-label": k.label ?? (k.off ? k.text + ". " + k.off : undefined), press: () => { if (!k.off) k.go(); } },
    inside ?? h("span", { class: "face" }, h("span", null, k.text), (k.off || k.small) && h("small", null, k.off || k.small)));
const quiet = (k: KeyOf): Node0 => key("ep-quiet", k, h("span", null, k.text));
const blocksOf = (job: OpenJob): ViewBlock[] => (job.shown?.view.pages ?? []).flatMap((p) => p.blocks);
/** Which block of the view is shown here. A block counts as seen only where its own content stood in sight. */
function shows(job: OpenJob): (word: string) => Record<string, number> {
  const all = blocksOf(job);
  return (word) => { const n = all.findIndex((b) => (b as { word?: string }).word === word || b.is === word); return n < 0 ? {} : { "data-n": n }; };
}
const slip = (id: string, cls: string, text: Child, ...more: Child[]): Node0 => h("div", { key: "slip:" + id, class: "ep-slip " + cls }, h("p", null, text), more);

// ---- The sheet with its places -------------------------------------------------------------------------------------------------

function place(job: OpenJob, m: ExamModel, s: ExamSlotModel, act: Act, small = true): Node0 {
  const w = words(job), here = small && m.tab === "choose" && m.activeSlot?.number === s.number, asks = s.item !== "" && s.missingPurpose;
  const says = [w("ep_slot_n", { n: s.number }), s.lies === "empty" ? w("ep_stop_empty", { n: s.number }) : s.lies === "pinned" ? w("ep_being_kept") : s.lies === "fell" ? w("ep_stop_fell", { n: s.number }) : "", asks ? w(s.expectedPercent === null ? "ep_stop_share" : "ep_stop_purpose", { n: s.number }) : ""].filter(Boolean).join(". ");
  return h("button", { key: "at:" + s.number, type: "button", class: ["ep-place", s.lies, here && "here", asks && "asks", (m.oldPrintsWrong || m.oldPrintsMaybe) && s.changed && "changed"].filter(Boolean).join(" "), "data-press": "slot:" + s.number, "aria-label": says, "aria-current": here ? "true" : undefined, press: () => { job.typed.delete("nos"); act.selectSlot(s.number); } },
    s.item !== "" && h("span", { key: "scrap:" + s.item, class: "ep-scrap" }, clip(job, s.item, s.label)), h("b", null, String(s.number)), asks && h("em", null, "?"));
}
/** So many places a phone shows at once; the one under the lamp stands in their middle. */
const IN_ROW = 5;
function sheet(job: OpenJob, m: ExamModel, act: Act): Node0 {
  const w = words(job), n = shows(job), last = m.slots.at(-1)?.number ?? 0, phone = onPhone(job), all = job.typed.get("nos") === "all", at = Math.max(0, m.slots.findIndex((s) => s.number === m.activeSlot?.number));
  const from = Math.max(0, Math.min(at - (IN_ROW >> 1), m.slots.length + 1 - IN_ROW)), row = !phone || all ? m.slots : m.slots.slice(from, from + IN_ROW), ends = row.at(-1)?.number === last && (!phone || all || row.length < IN_ROW);
  return h("section", { key: "sheet", class: "sheet ep-sheet", ...n("ep_slots_detail"), "aria-label": m.paperTitle },
    h("header", { key: "head" }, quiet({ id: "open:list", text: m.paperTitle || w("monthly_exam"), go: () => act.setTab("begin") }), m.mayEndAt > 0 && m.mayEndAt === m.chosenCount && quiet({ id: "end:here", text: w("ep_end_here", { n: m.mayEndAt }), go: () => act.endHere() }),
      phone && m.slots.length > IN_ROW && quiet({ id: "nos:all", text: w(all ? "ep_nos_few" : "ep_nos_all"), pressed: all, go: () => { job.typed.set("nos", all ? "" : "all"); job.desk.touch(); } })),
    h("div", { key: "places", class: phone ? "ep-places in-row" : "ep-places" },
      phone ? row.map((s) => place(job, m, s, act)) : m.groups.map((g) => [h("small", { key: "g:" + g.form }, w(g.word)), g.slots.map((s) => place(job, m, s, act))]),
      ends && !m.isLocked && last < m.maxExamItems && h("button", { key: "add", type: "button", class: "ep-place add", "data-press": "add:no", "aria-label": w("ep_add_no", { n: last + 1 }), press: () => act.addNumber() }, h("b", null, "+"))));
}

// ---- Two cuttings under the lamp -----------------------------------------------------------------------------------------------

function cutting(job: OpenJob, m: ExamModel, s: ExamSlotModel, c: CandidateModel, at: number, act: Act): Node0 {
  const w = words(job), side = at === 0 ? "A" : "B", off = m.isLocked || m.held !== "" ? w("ep_says_locked") : undefined, answers = job.typed.get("answers") === "yes";
  const own = s.compared?.own[at === 0 ? 0 : 1] ?? [], [first, ...rest] = own;
  return key(["ep-cut", c.isChosen && s.lies !== "fell" && "taken", c.isChosen && s.lies].filter(Boolean).join(" "), { id: "pick:" + s.number + ":" + side, text: side, off, pressed: c.isChosen, go: () => act.pickCandidate(side), label: [w(c.isChosen ? "ep_taken" : "ep_take", { side }), c.label, ...own, ...(s.compared?.same ?? [])].join(". ") },
    [h("span", { class: "ep-tab" }, side, h("kbd", null, String(at + 1))), h("span", { class: "ep-scrap" }, clip(job, c.key, c.label, answers)),
      first !== undefined && h("span", { class: "ep-why" }, h("b", null, first), rest.length > 0 && " · " + rest.join(" · "))]);
}
function ruler(job: OpenJob, m: ExamModel, s: ExamSlotModel, act: Act): Node0 {
  const w = words(job), off = m.isLocked || m.held !== "" || !s.item, n = shows(job), bare = !s.item, pct = bare ? s.ruleWording.expectedPercent : s.expectedPercent;
  return h("div", { key: "ruler", class: pct === null && s.item ? "ep-ruler asks" : "ep-ruler", ...n("ep_first_tries") },
    h("p", null, h("span", null, w("ep_who_right")), h("strong", null, pct === null ? "?" : pct + "%", pct !== null && (bare || s.shareBy === "rule" || s.shareBy === "his") && h("small", null, w(!bare && s.shareBy === "his" ? "ep_by_him_short" : "ep_by_rule_short")))),
    h("div", { class: "ep-scale", role: "group", "aria-label": w("ep_who_right") },
      s.tries.map((x) => h("i", { key: "t:" + x.name, class: "ep-tick", css: { "--at": x.rate }, "aria-hidden": "true" })), pct !== null && h("i", { key: "now", class: bare ? "ep-now maybe" : "ep-now", css: { "--at": pct }, "aria-hidden": "true" }),
      !bare && s.expectedTapOptions.map((p) => h("button", { key: "pct:" + s.number + ":" + p, type: "button", class: "ep-notch", css: { "--at": p }, "data-press": "pct:" + s.number + ":" + p, "aria-pressed": String(pct === p), "aria-disabled": off ? "true" : undefined, press: () => { if (!off) act.tapExpected(p); } }, String(p)))),
    h("small", null, s.tries.length ? w("ep_tries", { who: s.tries.map((x) => x.name + " " + x.rate + "%").join(", ") }) : w("ep_tries_none")));
}
function purpose(job: OpenJob, m: ExamModel, s: ExamSlotModel, act: Act): Node0 {
  const w = words(job), field = "catch:" + s.number, now = s.meantToCatch || s.ruleWording.meantToCatch, typed = job.typed.get(field), differs = s.typedCatch !== "";
  const by = differs ? "" : s.purposeBy === "model" ? "ep_by_model_short" : s.purposeBy === "nobody" && s.meantToCatch ? "ep_by_him_short" : "ep_by_rule_short";
  return h("div", { key: "purpose:" + s.number, class: "ep-purpose" },
    h("label", null, h("span", null, w("ep_catches")), h("input", { type: "text", maxlength: 120, "data-field": field, value: typed ?? now, disabled: m.isLocked || !s.item || undefined, input: (v) => { job.typed.set(field, v); job.desk.touch(); } })),
    differs ? key("yellow key", { id: "save:purpose", text: w("save"), go: () => act.savePurpose(typed!, s.expectedPercent === null ? "" : String(s.expectedPercent)) }) : h("small", null, w(by)));
}
function bench(job: OpenJob, m: ExamModel, act: Act): Node0 {
  const w = words(job), s = m.activeSlot!, n = shows(job), group = m.groups.find((g) => g.form === s.form), before = group?.slots[group.slots.findIndex((x) => x.number === s.number) - 1], open = !m.isLocked && m.held === "";
  return h("section", { key: "bench", class: "ep-bench", ...n("ep_candidates_detail"), "data-keys": "true", keys: (k) => { if (k !== "1" && k !== "2") return false; act.pickCandidate(k === "1" ? "A" : "B"); return true; } },
    h("header", { key: "head" }, h("strong", { key: "no:" + s.number }, String(s.number)), h("p", null, h("b", null, s.unitTitle || w(FORM_WORD[s.form])), s.unitTitle && s.candidatePair.length === 0 && h("span", null, w(FORM_WORD[s.form]))),
      open && m.units.filter((u) => u.level === "small").length > 1 && (s.planned || s.candidatePair.length === 0) && quiet({ id: "unit:next", text: w("ep_other_unit"), go: () => act.nextUnit() }),
      s.candidatePair.length > 0 && quiet({ id: "answers", text: w(job.typed.get("answers") === "yes" ? "ep_answers_hide" : "ep_answers_show"), pressed: job.typed.get("answers") === "yes", go: () => { job.typed.set("answers", job.typed.get("answers") === "yes" ? "" : "yes"); job.desk.touch(); } })),
    m.searchFailed && slip("search", "warns", w("ep_search_failed"), key("yellow key", { id: "search:again", text: w("ep_again"), go: () => act.searchAgain() })),
    s.candidatePair.length === 0
      ? h("p", { key: "none", class: "ep-none" }, m.searchFailed ? "" : w(s.others === "none" ? "ep_none_found" : "ep_looking"))
      : [s.compared && s.candidatePair.length > 1 && h("p", { key: "same", class: "ep-same" }, s.compared.same.length > 0 && [h("b", null, w("ep_both")), " " + s.compared.same.join(" · ")], s.compared.own[0].length === 0 && s.compared.own[1].length === 0 && h("b", { class: "none" }, " " + w("ep_no_difference"))),
        h("div", { key: "pair:" + s.number + ":" + s.offset, class: "ep-pair" }, s.candidatePair.map((c, i) => cutting(job, m, s, c, i, act)))],
    m.missingTypes.length > 0 && s.others !== "looking" && h("p", { key: "cache", class: "ep-note" }, w("ep_cache_missing")),
    s.candidatePair.length > 0 && [purpose(job, m, s, act), ruler(job, m, s, act)],
    open && before && !s.missingPurpose && !before.missingPurpose && h("div", { key: "more", class: "ep-more" }, quiet({ id: "move:prev", text: w("ep_swap_before", { n: before.number }), go: () => act.moveSlot(s.number, -1) })));
}
const FORM_WORD = { obj: "ep_group_obj", sbj: "ep_group_sbj", des: "ep_group_des" } as const;

// ---- Which exam, and a new one ---------------------------------------------------------------------------------------------------

function begin(job: OpenJob, m: ExamModel, act: Act): Child {
  const w = words(job), n = shows(job), f = m.beginForm, open = m.openExams.filter((x) => x.key !== m.paperKey || m.hasExam);
  return [
    open.length > 0 && h("section", { key: "open", class: "ep-stack", ...n("ep_open_exams") }, h("h3", null, w("ep_go_on_with")),
      open.map((x) => key("ep-lying", { id: "open:" + x.key, text: x.title, go: () => (x.key === m.paperKey ? act.setTab(m.paperState === "draft" ? "choose" : "pdf") : act.openExam(x.key, x.grade, x.student)) },
        [h("strong", null, x.title), h("span", null, [x.grade || m.allStudents.find((p) => p.key === x.student)?.name, w(x.lmsPaperNo || x.lmsPoolNo ? "ep_lms_is" : x.state)].filter(Boolean).join(" · "))]))),
    h("section", { key: "new", class: "sheet ep-new" }, h("h3", null, w("ep_new_paper")),
      h("div", { class: "ep-or", role: "group" }, (["grade", "pupil"] as const).map((x) => key("ep-side", { id: "begin:" + x, text: w(x === "grade" ? "ep_for_grade" : "ep_for_pupil"), pressed: f.mode === x, go: () => act.setBeginMode(x) }, h("span", null, w(x === "grade" ? "ep_for_grade" : "ep_for_pupil"))))),
      f.mode === "grade"
        ? h("div", { key: "grade", class: "ep-row" }, h("span", null, w("ep_which_grade")), m.grades.map((g) => key("ep-tag", { id: "grade:" + g, text: g, pressed: f.grade === g, go: () => act.setBeginField("grade", g) }, h("span", null, g))),
          h("input", { type: "text", class: "short", maxlength: 12, "data-field": "begin_grade", "aria-label": w("ep_grade"), placeholder: w("ep_grade_typed"), value: m.grades.includes(f.grade) ? "" : f.grade, input: (v) => { if (v || !m.grades.includes(f.grade)) act.setBeginField("grade", v); } }))
        : h("div", { key: "pupil", class: "ep-row" }, h("span", null, w("ep_pupil")), m.allStudents.map((p) => key("ep-tag", { id: "single:" + p.key, text: p.name, pressed: f.student === p.key, go: () => act.setBeginField("student", p.key) }, h("span", null, p.name)))),
      f.mode === "grade" && h("div", { key: "who", class: "ep-row", ...n("ep_grade_pupils") }, h("span", null, w("ep_who_sits")),
        m.gradePupils.length === 0 ? h("p", null, w(f.grade ? (job.ready ? "ep_no_grade_pupils" : "being_made_ready") : "ep_choose_grade_first")) : m.gradePupils.map((p) => key("ep-tag", { id: "pupil:" + p.key, text: p.name, pressed: p.selected, go: () => act.toggleBeginPupil(p.key) }, h("span", null, p.name)))),
      m.units.some((u) => u.level === "small") && h("div", { key: "units", class: "ep-row", ...n("ep_units") }, h("span", null, w("ep_units")), m.units.filter((u) => u.level === "small").map((u) => key("ep-tag", { id: "unit:" + u.key, text: u.title, pressed: u.selected, go: () => act.toggleBeginUnit(u.key) }, h("span", null, u.title)))),
      h("div", { key: "name", class: "ep-row" }, h("label", null, h("span", null, w("ep_title")), h("input", { type: "text", maxlength: 80, "data-field": "begin_title", value: f.title, input: (v) => act.setBeginField("title", v) })),
        h("label", { class: "short" }, h("span", null, w("ep_n_items")), h("input", { type: "number", min: "1", max: String(m.maxExamItems), "data-field": "begin_count", value: String(f.itemCount), input: (v) => act.setBeginField("count", v) })))),
  ];
}

// ---- The finished sheet, and what may become of it -----------------------------------------------------------------------------------

const teachers = (job: OpenJob): boolean => job.typed.get("pile") === "teacher";
function warnings(job: OpenJob, m: ExamModel): Child {
  const w = words(job), nos = m.slots.filter((s) => s.changed).map((s) => s.number);
  return (m.oldPrintsWrong || m.oldPrintsMaybe) && slip("old", m.oldPrintsWrong ? "wrong" : "warns", h("b", null, w(m.oldPrintsWrong ? "ep_old_prints" : "ep_old_prints_again")), nos.length > 0 && h("p", null, w("ep_changed_nos", { list: nos.join(", ") })));
}
function wholePaper(job: OpenJob, m: ExamModel, act: Act): Child {
  const w = words(job), n = shows(job), mine = teachers(job);
  return [
    h("div", { key: "piles", class: "ep-piles", role: "group" }, (["pupils", "teacher"] as const).map((x) => key("ep-pile", { id: "pile:" + x, text: w(x === "pupils" ? "ep_pile_pupils" : "ep_pile_teacher"), pressed: (x === "teacher") === mine, go: () => { job.typed.set("pile", x); job.desk.touch(); } }, h("span", null, w(x === "pupils" ? "ep_pile_pupils" : "ep_pile_teacher")))),
      m.hasPaperNumber || m.hasPoolNumber || (m.hasOpenEffect && !job.line) ? h("b", { class: "ep-there" }, !m.hasPaperNumber && !m.hasPoolNumber ? w("ep_making_open") : w(m.hasPoolNumber ? "ep_as_pool" : "ep_lms_is") + " · " + w("ep_lms_no", { n: m.lmsPaperNo || m.lmsPoolNo })) : null),
    warnings(job, m),
    h("section", { key: "whole", class: mine ? "sheet ep-whole mine" : "sheet ep-whole", ...n("items") },
      h("header", null, quiet({ id: "open:list", text: m.paperTitle, go: () => act.setTab("begin") }), h("span", null, w("ep_n_of", { n: m.slots.length }))),
      h("div", { class: "ep-columns" }, m.slots.map((s) => h("button", { key: "item:" + s.number, type: "button", class: (m.oldPrintsWrong || m.oldPrintsMaybe) && s.changed ? "ep-item changed" : "ep-item", "data-press": "slot:" + s.number, "aria-disabled": m.isLocked ? "true" : undefined, "aria-label": w("ep_slot_n", { n: s.number }) + ". " + s.label, press: () => { if (!m.isLocked) act.selectSlot(s.number); } },
        h("b", null, String(s.number)), clip(job, s.item, s.label, mine))))),
    h("p", { key: "note", class: "ep-note" }, [m.isLocked ? w("ep_says_locked") : w("ep_lift"), w("ep_page_note"), m.singleStudent ? "" : w("ep_no_drive")].filter(Boolean).join(" ")),
  ];
}
/** What goes to the LMS, every part of it in words, on the door behind which nothing comes back. */
function door(job: OpenJob, m: ExamModel, act: Act): Node0 {
  const w = words(job), n = shows(job), content = (job.answer?.content ?? {}) as { items?: { key?: string; type?: string; unitName?: string; difficulty?: number; points?: number }[] }, points = (content.items ?? []).map((x) => x.points).filter((x): x is number => typeof x === "number" && x > 0);
  const each = [...new Map(points.map((p) => [p, points.filter((x) => x === p).length]))], sumC = points.length ? sumCents(points) : 0, sum = sumC === null ? "" : formatCents(sumC);
  const how = m.lms.mode === "pool" ? w("ep_pool_no_points") : points.length ? w("ep_points_sum", { sum, how: each.map(([p, k]) => w("ep_points_each", { p, n: k })).join(", ") }) : w("ep_points_later");
  // Of each item what goes there with it, as the approval holds it: only the list shows which one has which points.
  const sent = (s: ExamSlotModel): string[] => { const x = content.items?.find((i) => i.key === s.item); return x ? [x.unitName ?? s.label, w(FORM_WORD[x.type as ExamSlotModel["form"]] ?? "not_known"), x.difficulty === undefined ? w("ep_level_unknown") : w("ep_slot_reason_diff", { n: x.difficulty }), x.points === undefined ? "" : w("ep_points_n", { n: x.points })] : [s.label]; };
  const off = job.shown?.view.presses.map((p) => p.off).find(Boolean) ?? "";
  const meta = blocksOf(job).find((b): b is Extract<ViewBlock, { is: "list" }> => b.is === "list" && b.word === "ep_meta");
  const unknownNos = meta?.lines.find((l) => l.key === "item_form_unknown_nos")?.text ?? "";
  const poolChoiceNos = meta?.lines.find((l) => l.key === "pool_choice_nos")?.text ?? "";
  return h("section", { key: "door", class: "sheet ep-door" },
    h("p", { class: "ep-never" }, w("ep_never_back")),
    h("div", { class: "ep-slab" },
      h("h3", { ...n("exam") }, m.paperTitle),
      !m.isLocked && h("div", { class: "ep-or", role: "group", ...n("make_as") }, (["paper", "pool"] as const).map((x) => key("ep-side", { id: "as:" + x, text: w(x === "paper" ? "ep_as_paper" : "ep_as_pool"), pressed: m.lms.mode === x, go: () => act.setMakeAs(x) }, h("span", null, w(x === "paper" ? "ep_as_paper" : "ep_as_pool"))))),
      h("p", null, w("ep_n_of", { n: m.slots.length }) + " · " + m.groups.map((g) => w(g.word) + " " + g.slots.length).join(", ")), h("p", null, how),
      m.lms.mode === "paper" && points.length > 0 && h("p", null, w("ep_points_lms_only")),
      unknownNos && h("p", { class: "met" }, w("ep_form_unknown_nos", { list: unknownNos })),
      poolChoiceNos && h("p", { class: "met" }, w("ep_pool_choice_nos", { list: poolChoiceNos })),
      m.lms.mode === "pool" && h("p", { class: m.lms.poolNot24 ? "met" : "" }, w(m.lms.poolNot24 ? "ep_pool_not_24" : "ep_pool_size_note")),
      off === "points_not_100" && sumC !== 10000 && key("yellow key", { id: "fix:points", text: w("ep_fix_points"), small: w("ep_again_small"), go: () => { act.fixEvenPoints(); job.typed.delete("tab"); } }),
      h("div", { ...n("items") }, h("ol", { class: "ep-lines", ...n("ep_slots_detail") }, m.slots.map((s) => h("li", { key: "l:" + s.number, class: off === "lecture_missing" && s.missingOuterKey ? "met" : "" }, h("b", null, String(s.number)), h("span", null, [...sent(s), s.unitTitle, s.meantToCatch, s.expectedPercent === null ? "?" : s.expectedPercent + "%"].filter(Boolean).join(" · ")))))),
      about(job, m)));
}
/** What stands beside the exam in the same answer: whom it is for and what was looked at. */
function about(job: OpenJob, m: ExamModel): Child {
  const w = words(job), n = shows(job), names = m.examPupils.map((p) => p.name).join(", "), units = m.units.filter((u) => u.level === "small").map((u) => u.title).join(", "), met = m.slots.reduce((k, s) => k + s.candidates.reduce((j, c) => j + c.met.length, 0), 0), all = m.slots.reduce((k, s) => k + s.candidates.length, 0);
  return h("div", { class: "ep-about" },
    h("p", { ...n("ep_meta") }, [m.grade || m.allStudents.find((p) => p.key === m.singleStudent)?.name, w(m.paperState), m.lastExamDay ? w("ep_last_exam_since", { day: m.lastExamDay }) : w("ep_no_last_exam")].filter(Boolean).join(" · ")),
    h("p", { ...n("ep_exam_pupils") }, h("span", { ...n("ep_units") }, w("ep_context", { who: names || w("ep_context_none"), units: units || w("ep_context_none") }))),
    h("p", { ...n("ep_candidates_detail") }, h("span", { ...n("ep_met_detail") }, w("ep_compared", { n: all, met })), " · ", h("span", { ...n("ep_first_tries") }, w("ep_tries_n", { n: m.firstTries.length }))),
    h("p", { ...n("ep_open_exams") }, h("span", { ...n("ep_grade_pupils") }, h("span", { ...n("ep_all_students") }, h("span", { ...n("ep_roster_read") }, w("ep_beside", { exams: m.openExams.length, grade: m.gradePupils.length, all: m.allStudents.length, read: blocksOf(job).reduce((k, b) => (b.is === "list" && b.word === "ep_roster_read" ? b.lines.filter((l) => { try { const a = JSON.parse(l.key ?? "[]") as unknown[]; return Boolean(a[1] && a[2]); } catch { return false; } }).length : k), 0) }))))));
}
const given = (job: OpenJob): boolean => job.line?.kind === "exam_assign" && job.line.state === "confirmed";
function assign(job: OpenJob, m: ExamModel, act: Act): Node0 {
  const w = words(job), n = shows(job), f = m.assignForm, field = (name: "day" | "start" | "end" | "minutes", type: string, word: string, value: string): Node0 => h("label", { class: "short" }, h("span", null, w(word)), h("input", { type, "data-field": "assign_" + name, value, input: (v) => act.setAssignField(name, v) }));
  return h("section", { key: "assign", class: "sheet ep-door" }, h("p", { class: "ep-never" }, w("ep_never_back")),
    h("div", { class: "ep-slab" }, h("h3", { ...n("exam") }, m.paperTitle, " · ", h("span", { ...n("items") }, w("ep_n_of", { n: m.slots.length }))),
      h("div", { class: "ep-row", ...n("time") }, field("day", "date", "ep_assign_date", f.day), field("start", "time", "ep_assign_start", f.start), field("end", "time", "ep_assign_end", f.end), h("span", { ...n("minutes") }, field("minutes", "number", "ep_assign_minutes", f.minutes === null ? "" : String(f.minutes)))),
      f.minutes === null && h("p", { class: "met" }, w("ep_assign_minutes_type")),
      h("div", { class: "ep-row", ...n("pupils") }, h("span", null, w("ep_who_sits")), m.examPupils.map((p) => { const t = m.assignTargets.find((x) => x.studentKey === p.lms), text = t ? p.name + " " + t.gradeNo + "-" + t.clsNo : p.name; return key("ep-tag", { id: "assign-pupil:" + p.key, text, pressed: f.selectedPupils.includes(p.key), go: () => act.toggleAssignPupil(p.key) }, h("span", null, text)); })),
      !job.ready ? h("p", null, w("being_made_ready")) : m.leftOutPupils.length > 0 && h("p", { class: "met" }, m.assignTargets.length ? w("ep_left_out_no_class", { who: m.leftOutPupils.map((p) => p.name).join(", ") }) : w("ep_assign_nobody_who", { who: m.leftOutPupils.map((p) => p.name).join(", ") })),
      f.reason === "ep_assign_end_bad" && h("p", { class: "met" }, w("ep_assign_end_bad")),
      h("p", { ...n("make_as") }, h("span", { ...n("ep_slots_detail") }, m.groups.map((g) => w(g.word) + " " + g.slots.length).join(", "))),
      about(job, m)));
}
/** To whom it goes stands at the end of both doors; it is a block of its own, and its word is the one of the recipient. */
function toWhom(job: OpenJob, m: ExamModel): Child {
  const all = blocksOf(job), at = all.findIndex((b) => b.is === "text" && !["exam", "make_as", "time", "minutes", "items"].includes(b.word)), b = all[at], w = words(job);
  return b?.is === "text" && h("p", { key: "to", class: "ep-to", "data-n": at }, w("ep_lms_to") + ": " + (m.tab === "lms" ? w(m.lms.mode === "pool" ? "ep_to_pools" : "ep_to_papers") : w(b.word) + (b.text ? " " + b.text : "")));
}

// ---- The tool --------------------------------------------------------------------------------------------------------------------------

let shownAt = "";
/** Another number, or another side of the tool, begins at its top. */
function toTop(job: OpenJob, m: ExamModel): void {
  const now = job.id + "|" + m.tab + "|" + (m.activeSlot?.number ?? 0);
  if (typeof document === "undefined" || now === shownAt) return;
  shownAt = now;
  requestAnimationFrame(() => { const roll = document.querySelector<HTMLElement>(".drawer.exam_paper .inside"); if (roll) roll.scrollTop = 0; });
}
function draw(job: OpenJob): Child {
  const m = model(job), act = actions(job);
  if (!m.loaded && !m.searchFailed) return h("section", { key: "wait", class: "sheet ep-blank", "aria-hidden": "true" });
  const s = m.activeSlot;
  if (m.tab === "choose" && s && s.candidatePair.length < 2 && s.others === "look" && !m.searchFailed && typeof document !== "undefined") setTimeout(() => act.lookIfBare(), 0);
  toTop(job, m);
  if (m.tab === "begin") return begin(job, m, act);
  if (m.tab === "choose") return h("div", { key: "table", class: "ep-table" }, h("div", { key: "left", class: "ep-left" }, sheet(job, m, act), warnings(job, m)), s && bench(job, m, act));
  if (m.tab === "lms") return [door(job, m, act), toWhom(job, m)];
  if (m.tab === "assign") return [assign(job, m, act), toWhom(job, m)];
  return wholePaper(job, m, act);
}

/** Below the state: what his thumb needs at this moment, and one key that goes on. */
function hand(job: OpenJob): Child {
  const m = model(job), act = actions(job), w = words(job), s = m.activeSlot, main = (k: KeyOf): Node0 => key("yellow key main ep-main", k), row = (...c: Child[]): Node0 => h("div", { key: "row", class: "ep-under" }, c);
  if (!m.loaded && !m.searchFailed) return null;
  if (m.tab === "begin") return h("div", { key: "hand", class: "ep-hand" }, main({ id: "begin:submit", text: w("ep_begin"), off: m.beginForm.beginReason ? w(m.beginForm.beginReason) : undefined, go: () => act.submitBegin() }));
  if (m.tab === "choose" && s) {
    const open = !m.isLocked && m.held === "", stop = m.chooseStop, side = (at: 0 | 1): Child => { const c = s.candidatePair[at], x = at === 0 ? "A" : "B"; return c && open && key(c.isChosen ? "yellow key ep-ab in" : "yellow key ep-ab", { id: "take:" + s.number + ":" + x, text: x, pressed: c.isChosen, label: w("ep_take", { side: x }), go: () => act.pickCandidate(x) }); };
    const phone = onPhone(job), share = open && s.item !== "" && s.expectedPercent === null;
    const others = open && !(share && phone) && key("plain key ep-others", { id: "others", text: w(s.others === "more" && s.offset + 2 >= s.candidates.length ? "ep_first_two" : "ep_two_others"), off: s.others === "none" ? w("ep_none_left") : s.others === "looking" ? w("ep_looking") : undefined, go: () => act.showOthers() });
    const these = w("these_n", { n: m.slots.length });
    const go = !open || (m.paperState !== "draft" && s.lies !== "loose" && !m.slots.some((x) => x.lies === "loose"))
      ? main({ id: "tab:pdf", text: w("ep_to_paper"), go: () => act.setTab("pdf") })
      : stop?.code === "ep_stop_order" ? main({ id: "sort:forms", text: w("ep_sort"), go: () => act.sortForms() })
        : stop && stop.number !== s.number ? key("plain key ep-main", { id: "jump:missing", text: w("ep_go_there", { n: stop.number }), small: w(stop.code, { n: stop.number }), go: () => act.jumpMissing() })
          : main({ id: "choose:all", text: these, small: m.wasPrinted ? w("ep_again_small") : undefined, off: m.canChooseAll ? undefined : stop ? w(share && stop.code === "ep_stop_share" ? "ep_all_first" : stop.code, { n: stop.number }) : w(m.chooseAllReason || "ep_being_kept"), go: () => act.chooseAll() });
    return h("div", { key: "hand", class: "ep-hand" }, row(share && phone ? s.expectedTapOptions.map((p) => key("yellow key ep-ab share", { id: "share:" + s.number + ":" + p, text: p + "%", go: () => act.tapExpected(p) })) : phone && side(0), others, phone && !share && side(1)), go);
  }
  if (m.tab === "lms" || m.tab === "assign") return h("div", { key: "hand", class: "ep-hand" }, key("plain key", { id: "tab:pdf", text: w(m.tab === "lms" && !m.isLocked ? "ep_lms_door_close" : "ep_back"), go: () => act.setTab("pdf") }));
  const mine = teachers(job), lms = m.canAssign ? key("plain key", { id: "tab:assign", text: w("ep_assign_tab"), go: () => act.setTab("assign") }) : m.lms.canMakeOnLms && key("plain key", { id: "tab:lms", text: w("ep_lms_door"), go: () => act.setTab("lms") });
  return h("div", { key: "hand", class: "ep-hand" }, row(lms), main({ id: mine ? "print:teacher" : "print:pupils", text: w(mine ? "ep_print_teacher" : "ep_print_pupils"), off: !m.pdf.ready ? w(m.pdf.reason) : mine && !m.teacher ? w("not_known") : undefined, go: () => act.openPrint(mine ? "teacher" : "pupils") }));
}

/** At rest the foot says how far the exam is; what became of a press is said by the frame. */
function says(job: OpenJob, is: string): string | undefined {
  const his = String(job.said?.press.do ?? "");
  // What only our store takes was never on its way to anybody.
  if (is === "refused" && !job.line && ["set_exam_slot", "choose_exam_items", "begin_exam"].includes(his)) return job.desk.word("not_saved");
  if (!["idle", "off", "making", "kept", "pressed", "asking_store"].includes(is)) return undefined;
  const m = model(job), w = words(job), s = m.activeSlot;
  if (!m.loaded && !m.searchFailed) return undefined;
  if (m.tab === "begin") return w("ep_says_begin");
  if (m.tab === "lms" || m.tab === "assign") return is === "kept" ? w("ep_says_chosen", { of: m.slots.length }) : undefined;
  if (m.isLocked) return w(m.hasOpenEffect ? "ep_making_open" : "ep_says_locked");
  if (m.tab === "choose" && s?.typedCatch) return w("ep_says_words", { n: s.number });
  if (m.tab === "choose" && s) return s.item !== "" && s.expectedPercent === null ? w("ep_stop_share", { n: s.number }) : m.chooseStop ? w("ep_says_choose", { n: s.number, done: m.chosenCount, of: m.slots.length }) : w(m.slots.some((x) => x.lies === "pinned") ? "ep_says_waits" : "ep_says_whole", { of: m.slots.length });
  return w("ep_says_chosen", { of: m.slots.length });
}

const face: Face = {
  kind: "exam_paper",
  sign: SIGN,
  of: "class",
  effects: ["exam_paper", "exam_assign"],
  waits: (r) => r.part === "effect" && (r.kind === "exam_paper" || r.kind === "exam_assign") && !["confirmed", "cancelled", "replaced"].includes(r.state),
  input: (_p, row, day) => {
    if (row?.part === "effect" && row.about) {
      return { paper: row.about, day: row.day || day, group: row.student.startsWith("class:") ? row.student.slice(6) : "class" };
    }
    return { paper: NEW_EXAM, day, group: "class" };
  },
  draw, hand, says, arrived,
  /** A paper for one pupil is that pupil's, though it hangs on the bench of the class. */
  whose: (job) => { const m = model(job); return m.singleStudent && (m.hasExam || !m.loaded) ? m.allStudents.find((p) => p.key === m.singleStudent)?.name || job.desk.nameOf(m.singleStudent) : ""; },
  /** Making on the LMS and assigning stand on the page only behind their door, and an assignment that was made is not offered twice. */
  out: (job) => { if (job.shown?.example) return false; const { tab } = model(job); return !(tab === "lms" || tab === "assign") || (tab === "assign" && given(job)); },
};

export default face;
