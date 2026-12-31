/** What goes between page and service besides the press itself. */
import { z } from "zod";
import { EFFECT_STATES } from "../effect/states.ts";
import { tapId } from "../keys.ts";
import { BOARD_PARTS } from "../schema/functions.ts";
import { CALENDAR_KINDS, EFFECT_KINDS, GATES, JOB_KINDS, LEFT_KINDS, RULE_FAULTS, STRAY_SOURCES, UNIT_LEVELS } from "../vocabulary.ts";
import { day, press, PRESS_NAMES, utc } from "./press.ts";

export const boardRow = z.object({
  part: z.enum(BOARD_PARTS), student: z.string(), key: z.string(), revision: z.string(), about: z.string(), label: z.string(),
  state: z.string(), kind: z.string(), day: z.string(), n: z.number().int(), text: z.string(), early: z.number().int().default(0),
  copied: z.number().int().default(0), was: z.string().default(""),
});

/** `GET /api/book/<edition>`: the units of a book in their order, `sql_book`. A board row names its unit by key only; the titles are here. */
export const bookUnit = z.object({ key: z.string(), parent: z.string(), level: z.enum(UNIT_LEVELS), title: z.string(), printed_no: z.string(), position: z.number().int(), page: z.number().int(), paper_no: z.string() });
export const book = z.object({ edition: z.string(), units: z.array(bookUnit) });
export type BookUnit = z.infer<typeof bookUnit>;

/** A decision behind a text has no `text`: `kind` and `choice` are keys, and the page shows their words. */
const blockLine = z.object({ text: z.string(), kind: z.string().optional(), choice: z.string().optional(), key: z.string().optional(), mark: z.enum(["open", "good", "warn"]).optional() });
export const viewBlock = z.discriminatedUnion("is", [
  z.object({ is: z.literal("text"), word: z.string(), text: z.string() }),
  z.object({ is: z.literal("list"), word: z.string(), lines: z.array(blockLine) }),
  /** `lines`: what his side rests on, such as the records behind a field of the week. */
  z.object({ is: z.literal("compare"), word: z.string(), his: z.string(), there: z.string(), lines: z.array(blockLine).optional() }),
  z.object({ is: z.literal("meter"), word: z.string(), n: z.number(), of: z.number() }),
  /** `limit` is in bytes of UTF-8, as the schema of the store counts; with `counts` "width" it is as wide as the LMS counts it (`textWidth`). */
  z.object({ is: z.literal("edit"), word: z.string(), field: z.string(), text: z.string(), limit: z.number().optional(), counts: z.literal("width").optional() }),
]);
export type ViewBlock = z.infer<typeof viewBlock>;
/** Blocks on one page, by the size it is drawn for (PAL workshop/application-design-best-practices.md:22-24). */
export const BLOCKS_A_PAGE = { pc: 10, phone: 4 } as const;
/**
 * A job's view. What does not fit on the first page goes on a further one; they lie one below the other, and the main button is off
 * until the last block of the last page was in sight (R49).
 */
export const viewPage = z.object({ blocks: z.array(viewBlock).max(BLOCKS_A_PAGE.pc) });
export const view = z.object({
  title: z.string(), pages: z.array(viewPage).min(1),
  /** Names from the table of words; `off` is a reason code, also from that table. */
  presses: z.array(z.object({ word: z.string(), does: z.string(), off: z.string().optional(), /** What stands in the braces of the word, such as `n` of "Save {n} fields". */ fill: z.record(z.string(), z.union([z.string(), z.number()])).optional() })).max(5),
});
export type View = z.infer<typeof view>;

/** After a restore: calls that the store does not know. Nothing of such a kind goes out before he has pressed `see_stray`. */
const strays = z.array(z.object({ key: z.string(), revision: z.string(), kind: z.enum(EFFECT_KINDS), source: z.enum(STRAY_SOURCES), subject: z.string(), day: z.string(), what: z.string(), found_at: z.string() }));
/**
 * A press that the engine could not take, again and again, while it took others: put aside so that those behind it go on. The service
 * keeps it whole; he tries it again or lets it go. `object` is what it was about (`<type>:<key>`), `choice` what he chose; both may be "".
 */
export const asideTap = z.object({ tap: tapId, do: z.enum(PRESS_NAMES as [string, ...string[]]), object: z.string(), student: z.string(), choice: z.string(), at: utc, device: z.string(), code: z.string() });
export type AsideTap = z.infer<typeof asideTap>;

/** Lines of the effects, also of those that belong to no pupil. */
export const effectLine = z.object({
  effect: z.string(), kind: z.enum(EFFECT_KINDS), /** The job that carries it out; "" for one from before a job was kept. */ job: z.union([z.enum(JOB_KINDS), z.literal("")]), subject: z.string(), thing: z.string(), day, state: z.enum(EFFECT_STATES), code: z.string(),
  /** Seconds he can still take it back; 0 when he cannot. */
  cancel_s: z.number().int(), ahead: z.number().int(),
  /** The screen must ask: still yes, how many sheets, did it happen. */
  ask: z.enum(["nothing", "still_yes", "sheets", "happened"]), sheets_total: z.number().int(),
  /** With `ask` "sheets": the printer has not ended, so he is asked first to switch it off or to clear its queue (`ask_why`). */
  stop_printer_first: z.boolean(),
  /** The printer of a print by its name; "" for all else. */
  printer: z.string(),
  /** Both texts, when it stopped because the row was not what he saw. */
  his: z.string().optional(), there: z.string().optional(),
  /** With `print_earlier_unclear`: the earlier prints he must count, with the sheets each had; no drift. */
  earlier: z.array(z.object({ print: z.string(), sheets: z.number().int(), what: z.string().optional(), when: z.string().optional(), printer: z.string().optional() })).optional(),
  /** With `sheets_missing`: the sheets that came out, as he counted them. */
  sheets_out: z.number().int().optional(),
});
export type EffectLine = z.infer<typeof effectLine>;

/** How far each kind is opened (R17). A kind without a line is `locked`. `subject` is the one he named; `revision` is "" while no gate stands. */
export const gate = z.object({ kind: z.enum(EFFECT_KINDS), revision: z.string(), state: z.enum(GATES), subject: z.string(), confirmed: z.number().int() });
/** After a restore: presses that the store lost (R53). `lost` counts them all, `presses` holds the newest 60. */
export const restored = z.object({ key: z.string(), revision: z.string(), since: z.string(), found_at: z.string(), lost: z.number().int(), presses: z.array(z.object({ at: z.string(), do: z.string(), object: z.string(), student: z.string() })) });
/** A rule that failed and proposes nothing until he starts it again (R47). */
export const stoppedRule = z.object({ rule: z.string(), revision: z.string(), version: z.string(), fault: z.enum(RULE_FAULTS), at: z.string() });
/**
 * As of when the results of a pupil stand (R57); `code` says why they could not be read now. `differs`: tests whose marks on the LMS are not
 * those of the store, by the numbers that differ; the store keeps its own.
 */
/** R94: `asked`, `begun` and `again` stand while a reading is wanted or made; `ended` and `fresh_results` say what came of the last one; `copy`: a part of it came from the copy of edu-ops, whose age nobody knows. */
export const resultsRead = z.object({ student: z.string(), at: z.string(), code: z.string().optional(), asked: z.string().optional(), by: z.enum(["press", "open"]).optional(), begun: z.string().optional(), again: z.string().optional(), ended: z.string().optional(), fresh_results: z.number().int().optional(), copy: z.boolean().optional(), part: z.boolean().optional(), differs: z.array(z.object({ sitting: z.string(), label: z.string(), numbers: z.array(z.number().int()) })).optional() });
/**
 * What a rule proposes for one object (`<type>:<key>`): `value` holds the fields of the press it would fill, `rule` is
 * `<name>@<version>`. `hidden` is drawn beforehand (R33): the page shows it only after his press and sends `blind`.
 */
export const proposal = z.object({
  object: z.string(),
  rule: z.string(),
  value: z.record(z.string(), z.unknown()),
  reason: z.string(),
  hidden: z.boolean(),
  facts: z.record(z.string(), z.union([z.number(), z.string(), z.boolean(), z.null()])).optional(),
});

/** A day of the calendar (`sql_calendar_days`), a class notice (`sql_class_reminders`), and a thing he left out or took back (`sql_left_out`): to change any again, a press names its revision. */
export const calendarDay = z.object({ key: z.string(), revision: z.string(), day, kind: z.enum(CALENDAR_KINDS), label: z.string(), student: z.string() });
export const classNotice = z.object({ key: z.string(), revision: z.string(), text: z.string(), kind: z.string(), due: z.string(), until_on: z.string().default("") });
export const leftOut = z.object({ key: z.string(), revision: z.string(), what: z.enum(LEFT_KINDS), object: z.string(), student: z.string(), on_day: day, in_force: z.number().int() });

/** `restored`: the store came back from a dump and is being compared; no press is taken (R52). */
export const STORE_SAYS = ["here", "away", "restored"] as const;
/** What was left half done and hangs out until done or left out (R12, R60). `object` is what `leave_out` takes; `day` of a week is its Monday. */
export const unfinished = z.object({ what: z.enum(["report", "message", "hand_in", "week"]), object: z.string(), student: z.string(), day });
/** A section he called done that may be wrong by its later first tries (`doneMayBeWrong`). */
export const doubt = z.object({ student: z.string(), section: z.string(), decision: z.string(), done_on: day, items: z.number().int(), wrong: z.number().int() });
export type Doubt = z.infer<typeof doubt>;
/** The effect kind each `board.unfinished` entry waits for. */
export const UNFINISHED_EFFECT: Readonly<Record<z.infer<typeof unfinished>["what"], (typeof EFFECT_KINDS)[number]>> = {
  report: "study_report", message: "alimtalk", hand_in: "drive", week: "cism",
};

/** Every pupil with the first day from the day of the board on when a lesson of theirs is (`sql_next_lessons`); "" when there is none in four weeks. Nobody of that day: then no lesson is today. */
export const nextLesson = z.object({ student: z.string(), name: z.string(), part: z.union([z.literal(1), z.literal(2)]), class_label: z.string(), day: z.union([day, z.literal("")]),
  /** When the class is, as `mon wed`, and since and until when; "" while no end is known. */ weekdays: z.string().default(""), from_on: z.string().default(""), until_on: z.string().default("") });
/** A record of a lesson that is not on the LMS, also of a pupil who is not on the board (`sql_records_open`). */
export const recordOpen = z.object({ student: z.string(), name: z.string(), day });

/** What stands beside the rows of a board: the event `beside` brings all of it whenever a part changes; on a board a part that is missing is empty. */
const beside = {
  strays, aside: z.array(asideTap), gates: z.array(gate), restores: z.array(restored), rules_stopped: z.array(stoppedRule), results: z.array(resultsRead), proposals: z.array(proposal),
  /** Open lines of `class:` and `teacher:`, which stand at no pupil. */
  effects: z.array(effectLine),
  /** The calendar from the first day the page shows to four weeks ahead. */
  days: z.array(calendarDay), left_out: z.array(leftOut),
  records_open: z.array(recordOpen).optional(),
  /** The reasons he gave for days of the class, the newest first (`sql_day_reasons`). */
  day_reasons: z.array(z.object({ kind: z.enum(CALENDAR_KINDS), label: z.string() })).optional(),
  /** Open reminders for the whole class (`student` absent). */
  class_notices: z.array(classNotice).default([]),
  unfinished: z.array(unfinished), /** Decisions whose check has come and that have no outcome. */ decisions_due: z.number().int(),
  /** Sections called done that may be wrong by now, the worst share first. */
  doubts: z.array(doubt).default([]).optional(),
};

/** `GET /api/board?part=1&day=...`: one lesson part in one answer, read ahead by the service. */
export const board = z.object({
  /** Counts up with every change; the event stream goes on from here. */
  seq: z.number().int(), day, part: z.union([z.literal(1), z.literal(2)]), read_at: utc, rows: z.array(boardRow),
  /** Who comes when. On a day without a lesson the rows are those of the next one, so that he can prepare it. Absent: not known. */
  next: z.array(nextLesson).optional(),
  strays: beside.strays.default([]), aside: beside.aside.default([]), gates: beside.gates.default([]), restores: beside.restores.default([]), rules_stopped: beside.rules_stopped.default([]),
  results: beside.results.default([]), proposals: beside.proposals.default([]), effects: beside.effects.default([]), days: beside.days.default([]), left_out: beside.left_out.default([]),
  records_open: beside.records_open, day_reasons: beside.day_reasons,
  class_notices: beside.class_notices,
  unfinished: beside.unfinished.default([]), decisions_due: beside.decisions_due.default(0), doubts: beside.doubts,
  /** Whether a model is there that writes words and reads a photo (`V/wording.ts`); absent, none is known. */
  wording: z.enum(["here", "not_here"]).optional(),
  effects_waiting: z.number().int(),
  /** Set while the store does not answer: the board is the last one, taps stay on the page. */
  store: z.enum(STORE_SAYS), lms: z.enum(["here", "busy", "away"]),
});
export type Board = z.infer<typeof board>;

/** The answer to a press. */
export const pressAnswer = z.discriminatedUnion("is", [
  /** Kept. The same tap again gives this again, with `again: true`, and changes nothing. */
  z.object({ is: z.literal("kept"), tap: tapId, again: z.boolean(), seq: z.number().int(), revisions: z.record(z.string(), z.string()), effect: z.string().optional(), note: z.string().optional() }),
  /** What he saw is no longer so. Nothing was changed; a new press, with a new tap id, settles it. */
  z.object({ is: z.literal("question"), tap: tapId, code: z.enum(["changed_since", "judged_since", "slot_taken", "text_not_shown"]),
    /**
     * What stands there now, with the time and device of the press that put it there. For a verdict it holds the judged
     * object and, as `lesson_decision:<key>`, the decision that stands: an item row of the board does not name it, and
     * without it `take_mine` could not say what it corrects. `fields`: for what the press would write over, the text or
     * choice that stands, by its names in the store; the page shows it beside its own, which it still holds, so neither is lost.
     * `copied`: no press of his but the word of an old record (R68); `at` is then the day of that record alone, and `device` is empty.
     */
    now: z.array(z.object({ object: z.string(), revision: z.string(), label: z.string(), at: z.string(), device: z.string(), copied: z.literal(true).optional(), fields: z.record(z.string(), z.unknown()).optional() })),
    choices: z.array(z.enum(["keep_theirs", "take_mine", "look"])).min(1) }),
  /** A rule says no. `code` is that of the store's criterion and has a line in the table of words. */
  z.object({ is: z.literal("refused"), tap: tapId, code: z.string(), field: z.string().optional(),
    /** With `kind_first_only`: for whom the kind is open, and the effect of that one that is in the way with its day and state; "" where nothing is, `confirmed` when only [Open for all] is left. */
    first: z.object({ subject: z.string(), effect: z.string(), day: z.string(), state: z.string() }).optional() }),
  /** The engine cannot take this press. The service holds it, every page shows it (`board.aside`), and nothing is changed by it yet. */
  z.object({ is: z.literal("aside"), tap: tapId, code: z.string() }),
  /** The store is away: the page keeps the tap and says "not kept yet". HTTP 503. */
  z.object({ is: z.literal("not_kept"), tap: tapId, retry_after_s: z.number().int() }),
]);
export type PressAnswer = z.infer<typeof pressAnswer>;
export const HTTP_OF: Readonly<Record<PressAnswer["is"], number>> = { kept: 200, question: 409, refused: 422, aside: 202, not_kept: 503 };

/**
 * `POST /api/outbox`: what a page kept while it was offline, in the order of the presses. Each gets its own answer; what an earlier one of them left, a later one saw,
 * and so did one of a later call: the service holds what came from this device (`afterKept`). The page sends each press as it made it, never changed.
 */
export const outbox = z.object({ taps: z.array(press).min(1).max(200) });
export const outboxAnswer = z.object({ answers: z.array(pressAnswer) });

/** Which board: the query of `GET /api/board` and of `GET /api/events`. Without a day it is today, in the zone of the academy. */
export const boardAsk = z.object({ day: day.optional(), part: z.enum(["1", "2"]).default("1").transform((p) => (p === "1" ? 1 : 2) as 1 | 2), after: z.coerce.number().int().min(0).optional() });

/**
 * `GET /api/events?day=...&part=1&after=<seq>`: server-sent events of one board; what is of no board goes to
 * everyone. `id` is `seq`, so a page that comes back gives Last-Event-ID and misses nothing; when the gap is
 * too old, or `after` is not given, it gets `board` and starts afresh.
 */
export const event = z.discriminatedUnion("is", [
  z.object({ is: z.literal("board"), seq: z.number().int(), board }),
  z.object({ is: z.literal("rows"), seq: z.number().int(), put: z.array(boardRow), gone: z.array(z.object({ part: z.enum(BOARD_PARTS), key: z.string() })) }),
  z.object({ is: z.literal("effect"), seq: z.number().int(), line: effectLine }),
  /** What stands beside the rows, whole, whenever it changes. */
  z.object({ is: z.literal("beside"), seq: z.number().int(), ...beside }),
  /** The reading behind a draft is there (R58): the page asks for this job again and gets it without a second reading. */
  z.object({ is: z.literal("job"), seq: z.number().int(), kind: z.enum(JOB_KINDS), input: z.record(z.string(), z.unknown()) }),
  /** A long job on its way: rendering, printing, reading. */
  z.object({ is: z.literal("progress"), seq: z.number().int(), job: z.string(), word: z.string(), n: z.number(), of: z.number() }),
  z.object({ is: z.literal("health"), seq: z.number().int(), store: z.enum(STORE_SAYS), lms: z.enum(["here", "busy", "away"]) }),
  /** A new version is installed: the page keeps its taps and loads itself anew. */
  z.object({ is: z.literal("reload"), seq: z.number().int(), version: z.string() }),
]);
export type ServerEvent = z.infer<typeof event>;

/** `POST /api/aside`: his word on a press that was put aside. Answered with those that are left. */
export const asideAsk = z.object({ tap: tapId, then: z.enum(["again", "let_go"]) });
export const asideAnswer = z.object({ aside: z.array(asideTap) });

/** `POST /api/job/<kind>`: what the page gives; the number of the pupil on the LMS is added by the service. */
export const jobAsk = z.object({ input: z.record(z.string(), z.unknown()), edits: z.record(z.string(), z.unknown()).default({}), size: z.enum(["pc", "phone"]).default("pc"), /** Explicit retry: bypasses cached refusals and failed reading memory. */ again: z.literal(true).optional() });
/** The bounds of R54 in bytes of canonical JSON; `seen` is what the service sets aside for it in the request; `beside` limits `jobAnswer.beside`. */
export const BOUNDS = { content: 40_000, week: 60_000, request: 60_000, seen: 4_000, beside: 16_000 } as const;
/** How full each bound is that this draft can meet; a meter shows the fullest. */
export const bytes = z.object({ content: z.number().int(), week: z.number().int().optional(), request: z.number().int() });
/**
 * The view of one job, made by its `view`. `code` says why it is not whole: `reading` while what the LMS or the PC must tell is still
 * on its way (R58; the event `job` follows), else the code of a fact that nobody could read.
 */
export const jobAnswer = z.object({
  job: z.string(), view, digest: z.string(), base: z.string(), content: z.record(z.string(), z.unknown()), recipient: z.string(), code: z.string().optional(),
  /** The press of the main button, for exactly this draft: the page adds tap, time and device, and `decided` to a text. */
  press: z.record(z.string(), z.unknown()).optional(),
  /** The revisions the draft was made from: the `saw` of that press. */
  saw: z.record(z.string(), z.string()).optional(),
  bytes: bytes.optional(),
  /** It shows what may stand on the screen only (answers of items): the page drops it when the drawer closes (R81). */
  screen_only: z.literal(true).optional(),
  /** Facts shown beside the draft that never enter `digest`, `base`, `saw` or the press. */
  beside: z.record(z.string(), z.unknown()).optional(),
});
export type JobAnswer = z.infer<typeof jobAnswer>;

/** `POST /api/read`: "Read today", and the pupil he opened (R57). Without a pupil it is the lesson part of today. It is asked for only; the rows come by the events. */
export const readAsk = z.object({ student: z.string().min(1).max(200).optional(), /** "Read today": read although five minutes have not passed. */ again: z.literal(true).optional() });
export const readAnswer = z.object({ results: z.array(resultsRead) });

const colour = z.string().regex(/^#[0-9a-f]{6}$/);
/** What can be recoloured in the room, the second look of the page. */
export const ROOM_PARTS = ["touch", "touchInk", "printer", "recorder", "board", "desk", "metal", "ok", "bad", "written", "done", "again", "wall", "bench", "paper", "ink", "dim", "plate", "light", "typer", "typerKey", "slip"] as const;
const roomColours = z.partialRecord(z.enum(ROOM_PARTS), colour).optional();
/** `GET` and `PUT /api/settings`: his look, kept by the service so that PC and phone agree. */
export const settings = z.object({
  language: z.enum(["en", "ko"]).default("en"), text_px: z.number().int().min(11).max(32).default(18), parts_scale: z.number().min(0.7).max(1.6).default(1),
  motion: z.enum(["full", "little", "none"]).default("full"), sound: z.boolean().default(false), scene: z.enum(["3d", "flat"]).default("3d"),
  hide: z.enum(["all", "all_but_present"]).default("all_but_present"), hide_by: z.array(z.enum(["button", "gesture"])).default(["button", "gesture"]),
  /** The day on which he wants no question for a reason (R6 of jobs.md); on any other he is asked. */ no_reasons_on: z.union([day, z.literal("")]).default(""),
  /** One notice at 22:00 while a record is not saved, only while the page is open (R28 of jobs.md). */ notice_at_22: z.boolean().default(false),
  pupil_colours: z.record(z.string(), colour).default({}), part_colours: z.partialRecord(z.enum(["button", "plate", "paper", "bench"]), colour).optional(), button_places: z.record(z.string(), z.enum(["left", "middle", "right"])).default({}),
  /** Which page he sees: the room with its machines and marbles, or the one of plates, which is the way back. The colours of the room are kept for day and night apart. */
  look: z.enum(["today", "bench"]).default("bench"), room_day: roomColours, room_night: roomColours,
});
export type Settings = z.infer<typeof settings>;

/** Method and path of every call; the service answers nothing else. */
export const ROUTES = {
  board: ["GET", "/api/board"], book: ["GET", "/api/book/:edition"], events: ["GET", "/api/events"], press: ["POST", "/api/press"], outbox: ["POST", "/api/outbox"],
  job: ["POST", "/api/job/:kind"], photo: ["PUT", "/api/photo/:digest"], photo_read: ["GET", "/api/photo/:digest"],
  /** One page of a file as a picture, and the picture of an item, which the runner fetched and keeps: the page asks no foreign address. */
  page: ["GET", "/api/page/:digest/:n"], card: ["GET", "/api/card/:item"], read: ["POST", "/api/read"], aside: ["POST", "/api/aside"], settings_read: ["GET", "/api/settings"], settings_write: ["PUT", "/api/settings"], health: ["GET", "/api/health"],
} as const;
