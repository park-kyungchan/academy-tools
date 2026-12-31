/** Non-drawing logic and state model for `book_report` (R69 to R71). */
import type { OpenJob } from "../../job.ts";

/** What a small unit has: "ok", "ug" (sat, nobody has marked it), "ex" (excepted for this pupil), "no". */
export type Has = "ok" | "ug" | "ex" | "no";

export interface ReportUnitLine {
  key: string;
  title: string;
  sectionsLabel: string;
  clinicLabel: string;
  dailyBasicLabel: string;
  dailyAdvancedLabel: string;
  hasMissing: boolean;
  sectionsDone: number;
  sectionsTotal: number;
  clinic: Has;
  basic: Has;
  advanced: Has;
  openPress: string;
  /** It lies on the board: a book that is finished is not there, and then nothing can be opened. */
  onBoard: boolean;
  open: () => void;
}
export interface ReportMissingLine {
  key: string;
  title: string;
  parent: string;
  accepted: boolean;
  /** Some items of it are still open; else nobody has seen any result. */
  begun: boolean;
  onBoard: boolean;
  openPress: string;
  open: () => void;
}
export interface ReportKey {
  press: string;
  text: string;
  off: string;
  offText: string;
  go: () => void;
}
export interface ReportModel {
  loaded: boolean;
  title: string;
  pupilName: string;
  file: string;
  version: string;
  recipientText: string;
  bookState: string;
  bookStateText: string;
  reportState: string;
  reportStateText: string;
  handedIn: boolean;
  /** Printed, or it lies on Drive: only then there is a report that he can have handed in. */
  out: boolean;
  /** "Handed in" rests its six seconds on this device, or is on its way: the store does not have it yet. */
  handing: "" | "rests" | "going";
  /** He took the next version after a refusal, so this one goes up. */
  bumped: boolean;
  needsGapDecision: boolean;
  needsNewVersion: boolean;
  suggestedVersion: string;
  openSectionTitles: string[];
  missingUnits: ReportMissingLine[];
  /** Of the holes that were counted, those whose small unit has every result by now: only counting anew closes them. */
  filledSince: number;
  smallUnits: ReportUnitLine[];
  bookTotalDone: boolean;
  unitTotalDone: boolean;
  certRequired: boolean;
  certReady: boolean;
  certText: string;
  keys: {
    endBook: ReportKey;
    recheck: ReportKey;
    holdBack: ReportKey;
    goOn: ReportKey;
    print: ReportKey;
    handIn: ReportKey;
    /** Within the six seconds it is as if he had not pressed; after them it is a correction. */
    handBack: ReportKey;
    notHandedIn: ReportKey;
    bumpVersion: ReportKey;
    /** The report on the certification test (R71). No job makes it yet: the key says so and never goes. */
    certReport: ReportKey;
  };
  labels: {
    book: string;
    pupils: string;
    file: string;
    version: string;
    bookState: string;
    reportState: string;
    openSections: string;
    openBeforeEnd: string;
    gaps: string;
    smallUnits: string;
    totals: string;
    bookTotal: string;
    unitTotal: string;
    doneTag: string;
    missingTag: string;
    openHole: string;
    certTitle: string;
    newVersionNote: string;
    endBookWaits: string;
    notHandedIn: string;
    driveNote: string;
    handedInDone: string;
  };
  setVersion: (v: string) => void;
}

function nextVersion(v: string): string {
  const m = /^(.*?)(\d+)$/.exec(v.trim());
  if (m) return `${m[1]}${Number(m[2]) + 1}`;
  return v.trim() ? `${v.trim()}-2` : "v2";
}

function sawFor(job: OpenJob, obj: string): string {
  const fromAnswer = job.answer?.saw?.[obj];
  return fromAnswer !== undefined ? fromAnswer : job.desk.revisionOf(obj);
}

function makeKey(job: OpenJob, press: string, text: string, off: string, go: () => void): ReportKey {
  return {
    press,
    text,
    off,
    offText: off ? job.desk.word(off) : "",
    go: () => { if (!off) go(); },
  };
}

/** The line broke under it: nobody refused it, so it goes again. */
const NOT_ASKED: ReadonlySet<string> = new Set(["line_away", "answer_lost", "store_silent", "store_restored"]);
/**
 * What follows on the end of a book (R70): once the store has it, the holes are sent and the card of the pupil opens for the next book. The end
 * may wait for the line for hours, the list of holes may not, so this waits as long as the page lives. It opens nothing over a tool that he has gone on to.
 */
function afterEnd(job: OpenJob, tap: string, check: () => string, card: () => void): void {
  const { desk } = job;
  let pause = 10, sent = "", ended = false;
  const step = (): void => {
    const end = desk.said.get(tap)?.how;
    if (!ended && (end === undefined || end === "refused" || end === "question")) return;
    if (end === "kept" && !ended) { ended = true; pause = 10; if (desk.sheet?.is === "job" && desk.sheet.job === job) card(); }
    if (ended) {
      const said = sent ? desk.said.get(sent) : undefined, lost = said?.how === "refused" && said.answer?.is === "refused" && NOT_ASKED.has(said.answer.code);
      if (sent && !lost && said?.how !== "waiting" && said?.how !== "asking") return;
      if ((!sent || lost) && desk.outbox.line && desk.device.online()) sent = check();
    }
    pause = Math.min(1000, pause * 1.1);
    setTimeout(step, pause);
  };
  setTimeout(step, pause);
}

export function model(job: OpenJob): ReportModel {
  const { desk } = job;
  const w = (code: string, fill?: Record<string, string | number>): string => desk.word(code, fill);
  const student = String(job.input["student"] ?? job.subject);
  const reportKey = String(job.input["report"] ?? "");
  const reportObj = `book_report:${reportKey}`;
  const bookObj = `student_book:${reportKey}`;

  const viewBlocks = (job.shown?.view.pages ?? []).flatMap((p) => p.blocks);
  const textOf = (word: string): string => {
    const b = viewBlocks.find((x) => x.is === "text" && x.word === word);
    return b && b.is === "text" ? b.text : "";
  };
  const listOf = (word: string) => {
    const b = viewBlocks.find((x) => x.is === "list" && x.word === word);
    return b && b.is === "list" ? b.lines : [];
  };

  const loaded = job.answer !== undefined && job.answer.code !== "reading";
  const c = job.answer?.content as { file?: string; name?: string; title?: string; version?: string } | undefined;
  const title = textOf("book") || c?.title || String(job.input["title"] ?? "");
  const pupilName = textOf("pupils") || c?.name || String(job.input["name"] ?? "");
  const file = textOf("file") || c?.file || "";
  const version = typeof job.edits["version"] === "string" ? job.edits["version"] : (textOf("version") || c?.version || "v1");
  const recipientText = w("to_drive_reports");

  const bookState = textOf("br.book_state") || (loaded ? "finished" : "");
  const reportState = textOf("br.report_state");
  const handedIn = reportState === "submitted";

  const openLines = listOf("br.open_sections");
  const missingLines = listOf("br.gaps");
  const acceptedKeys = new Set(listOf("br.gaps_accepted").map((x) => x.key ?? "").filter(Boolean));
  const missingKeys = missingLines.map((x) => x.key ?? "").filter(Boolean);
  const needsGapDecision = missingKeys.length > 0 && !missingKeys.every((k) => acceptedKeys.has(k));

  const last = job.said?.press.do === "move_book_report" && job.said.press.state === "submitted" ? job.said : undefined;
  const handing: ReportModel["handing"] = !last || handedIn ? "" : desk.outbox.inMoment(last.press.tap) ? "rests" : ["waiting", "asking", "kept"].includes(last.how) ? "going" : "";
  // The store says it, or the press of this tool was read back there.
  const out = ["on_drive", "printed"].includes(reportState) || (job.line?.state === "confirmed" && ["draft", "held_back"].includes(reportState));
  const heldReport = job.held(reportObj);
  const heldBook = job.held(bookObj);

  /** A plate of the board is a small unit; a section lies in it. The board holds the books in use, so a finished one has no plate. */
  const plates = desk.pupils().find((p) => p.key === student)?.units ?? [];
  const plateOf = (unit: string): string => plates.find((u) => u.key === unit || u.sections.some((s) => s.key === unit))?.key ?? "";
  const openBoard = (unit: string): void => {
    const plate = plateOf(unit);
    if (!plate) return;
    desk.goUnit(student, plate);
    desk.show(null);
  };
  /** A finished book lies on no board, but its holes can still be filled there (R70, R88). */
  const holed = bookState === "finished" && !handedIn && desk.partOf(student) !== undefined;
  const openHoles = (unit: string): void => { void desk.goHoles(student, reportKey.slice(reportKey.indexOf("|") + 1), title, unit, missingKeys).then((there) => { if (there) desk.show(null); else { desk.line = { word: "not_read" }; desk.touch(); } }); };

  const smallUnits: ReportUnitLine[] = listOf("br.small_units").map((line) => {
    const parts = Object.fromEntries((line.kind ?? "").split(",").map((kv) => kv.split(":") as [string, string]));
    const [secDone = "0", secTotal = "0"] = (parts["s"] ?? "0/0").split("/");
    const has = (code: string | undefined): Has => (code === "ok" || code === "ug" || code === "ex" ? code : "no");
    const flag = (code: string | undefined): string => (code === "ok" ? w("br.done_tag") : code === "ex" ? w("br.waived_tag") : code === "ug" ? w("br.ungraded_tag") : w("br.missing_tag"));
    return {
      key: line.key ?? "",
      title: line.text,
      sectionsLabel: w("br.sections_count", { n: secDone, of: secTotal }),
      clinicLabel: `${w("clinic")}: ${flag(parts["c"])}`,
      dailyBasicLabel: `${w("daily_test")} ${w("basic")}: ${flag(parts["b"])}`,
      dailyAdvancedLabel: `${w("daily_test")} ${w("advanced")}: ${flag(parts["a"])}`,
      hasMissing: line.mark === "warn",
      sectionsDone: Number(secDone), sectionsTotal: Number(secTotal), clinic: has(parts["c"]), basic: has(parts["b"]), advanced: has(parts["a"]),
      openPress: `hole:${line.key ?? ""}`,
      onBoard: plateOf(line.key ?? "") !== "" || (holed && missingLines.some((x) => x.choice === line.key)),
      open: () => (plateOf(line.key ?? "") ? openBoard(line.key ?? "") : openHoles(line.key ?? "")),
    };
  });

  // A hole that was counted once stays in the answer until it is counted anew, also when he has filled it meanwhile.
  const whole = new Set(smallUnits.filter((u) => u.sectionsTotal > 0 && u.sectionsDone === u.sectionsTotal).map((u) => u.key));
  const stillMissing = missingLines.filter((x) => !whole.has(x.choice ?? "")).map((x) => x.key ?? "").filter(Boolean);
  const totals = listOf("br.totals");
  const bookTotalDone = totals.find((t) => t.key === "book_unit_test")?.kind === "graded";
  const unitTotalDone = totals.find((t) => t.key === "lms_unit_test")?.kind === "graded";

  const certMissing = viewBlocks.some((b) => b.is === "text" && b.word === "br.cert_missing");
  const certReady = viewBlocks.some((b) => b.is === "text" && b.word === "br.cert_ready");
  const certRequired = certMissing || certReady;

  const needsNewVersion = job.line?.code === "drive_file_exists" || job.answer?.code === "drive_file_exists";
  const suggestedVersion = needsNewVersion ? nextVersion(version) : version;

  const baseReportOff = !loaded ? (job.why || "being_made_ready") : heldReport;
  const endBookOff = !loaded ? (job.why || "being_made_ready") : heldBook || (bookState !== "in_use" ? "book_not_in_use" : "");
  // Looked up already and not answered yet: a second press would only ask the same again.
  const looking = [...desk.said.values()].some((x) => (x.how === "waiting" || x.how === "asking") && x.press.do === "check_book_report" && x.press.student_book === reportKey);
  const recheckOff = baseReportOff || (looking ? "pressed_now" : handedIn ? "handed_in_already" : "");
  const holdBackOff = baseReportOff || (!reportState ? "book_report_missing" : handedIn ? "handed_in_already" : "");
  const goOnOff = baseReportOff || (!reportState ? "book_report_missing" : handedIn ? "handed_in_already" : missingKeys.length === 0 ? "nothing_changed" : "");
  const printOff = !loaded
    ? (job.why || "being_made_ready")
    : desk.kind === "phone"
      ? "ready_for_pc"
      : !reportState
        ? "book_report_missing"
        : handedIn
          ? "handed_in_already"
          : needsGapDecision
            ? "sections_without_result"
            : "";
  const handInOff = baseReportOff || (!reportState ? "book_report_missing" : handedIn ? "handed_in_already" : !out ? "br.not_out" : handing ? "being_kept" : "");

  const sendRecheck = (): string => {
    const missing = stillMissing;
    const sent = job.give({
      do: "check_book_report",
      student_book: reportKey,
      missing: [...missing],
      saw: { [reportObj]: sawFor(job, reportObj) },
    }, undefined, undefined, []);
    desk.touch();
    return sent;
  };

  const sendEndBook = (): void => {
    if (endBookOff) return;
    const tap = job.give({
      do: "end_book",
      student_book: reportKey,
      on: job.day,
      saw: { [bookObj]: sawFor(job, bookObj) },
    }, undefined, undefined, []);
    if (tap) afterEnd(job, tap, sendRecheck, () => { if (desk.faces.some((f) => f.kind === "pupil_card")) void desk.openJob("pupil_card", student, { student, day: job.day }); });
    desk.touch();
  };

  const sendHoldBack = (): void => {
    if (holdBackOff) return;
    job.give({
      do: "move_book_report",
      book_report: reportKey,
      state: "held_back",
      on: job.day,
      saw: { [reportObj]: sawFor(job, reportObj) },
    }, undefined, undefined, []);
    desk.touch();
  };

  const sendGoOn = (): void => {
    if (goOnOff) return;
    job.give({
      do: "move_book_report",
      book_report: reportKey,
      state: "go_on",
      on: job.day,
      gaps: [...missingKeys],
      saw: { [reportObj]: sawFor(job, reportObj) },
    }, undefined, undefined, []);
    desk.touch();
  };

  const sendHandIn = (): void => {
    if (handInOff) return;
    job.give({
      do: "move_book_report",
      book_report: reportKey,
      state: "submitted",
      on: job.day,
      saw: { [reportObj]: sawFor(job, reportObj) },
    }, undefined, undefined, [], undefined, { moment: true });
    desk.touch();
  };
  const sendNotHandedIn = (): void => {
    job.give({
      do: "move_book_report",
      book_report: reportKey,
      state: "not_handed_in",
      on: job.day,
      saw: { [reportObj]: sawFor(job, reportObj) },
    }, undefined, undefined, []);
    desk.touch();
  };

  const openPrint = (): void => {
    if (printOff) return;
    void desk.openJob("print", student, {
      subject: student,
      student,
      thing: `report:${reportKey}`,
      day: job.day,
    });
  };

  const bookStateLabel = bookState === "in_use" ? w("in_use") : bookState === "finished" ? w("finished") : bookState === "reference" ? w("reference") : w("not_known");
  const reportStateLabel = reportState === "draft" ? w("draft")
    : reportState === "held_back" ? w("held_back")
      : reportState === "on_drive" ? w("on_drive")
        : reportState === "printed" ? w("printed")
          : reportState === "submitted" ? w("submitted")
            : w("br.no_report_yet");

  return {
    loaded,
    title,
    pupilName,
    file,
    version,
    recipientText,
    bookState,
    bookStateText: bookStateLabel,
    reportState,
    reportStateText: reportStateLabel,
    handedIn,
    out,
    handing,
    bumped: job.typed.get("br:bumped") === version && !needsNewVersion,
    needsGapDecision,
    needsNewVersion,
    suggestedVersion,
    openSectionTitles: openLines.map((x) => x.text),
    missingUnits: missingLines.map((x) => ({
      key: x.key ?? "",
      title: x.text,
      parent: x.choice ?? "",
      accepted: acceptedKeys.has(x.key ?? ""),
      begun: openLines.some((o) => o.key === x.key),
      onBoard: plateOf(x.choice || (x.key ?? "")) !== "" || plateOf(x.key ?? "") !== "" || (holed && x.choice !== undefined && x.choice !== ""),
      openPress: `hole:${x.key ?? ""}`,
      open: () => (plateOf(x.choice ?? "") ? openBoard(x.choice!) : plateOf(x.key ?? "") ? openBoard(x.key ?? "") : openHoles(x.choice ?? "")),
    })),
    filledSince: missingKeys.length - stillMissing.length,
    smallUnits,
    bookTotalDone,
    unitTotalDone,
    certRequired,
    certReady,
    certText: certReady ? w("br.cert_ready") : certMissing ? w("br.cert_missing") : "",
    keys: {
      endBook: makeKey(job, "br:end-book", w("end_book"), endBookOff, sendEndBook),
      recheck: makeKey(job, "br:recheck", w("br.recheck"), recheckOff, () => { sendRecheck(); }),
      holdBack: makeKey(job, "br:hold-back", w("hold_back"), holdBackOff, sendHoldBack),
      goOn: makeKey(job, "br:go-on", w("go_on_with_gaps", { n: missingKeys.length }), goOnOff, sendGoOn),
      print: makeKey(job, "br:print", w("print"), printOff, openPrint),
      handIn: makeKey(job, "br:hand-in", w("handed_in"), handInOff, sendHandIn),
      handBack: makeKey(job, "br:hand-back", w("br.take_back"), handing === "rests" ? "" : "being_kept", () => { void job.takeBack(); desk.touch(); }),
      notHandedIn: makeKey(job, "br:not-handed", w("br.not_handed_after_all"), baseReportOff || (handedIn ? "" : "not_handed_in"), sendNotHandedIn),
      certReport: makeKey(job, "br:cert", w("br.cert_make"), certReady ? "br.cert_not_here" : "br.cert_no_test", () => {}),
      bumpVersion: makeKey(job, "br:bump-version", w("br.bump_version", { v: suggestedVersion }), handedIn ? "handed_in_already" : "", () => {
        // The refusal is read: what stands in the foot from now on is about the version that goes next.
        job.typed.set("br:bumped", suggestedVersion);
        const next = suggestedVersion;
        job.read();
        job.set({ version: next });
      }),
    },
    labels: {
      book: w("book"),
      pupils: w("pupils"),
      file: w("file"),
      version: w("version"),
      bookState: w("br.book_state"),
      reportState: w("br.report_state"),
      openSections: w("br.open_sections"),
      openBeforeEnd: w("br.open_before_end"),
      gaps: w("br.gaps"),
      smallUnits: w("br.small_units"),
      totals: w("br.totals"),
      bookTotal: w("book_unit_test"),
      unitTotal: w("lms_unit_test"),
      doneTag: w("br.done_tag"),
      missingTag: w("br.missing_tag"),
      openHole: w("br.open_hole"),
      certTitle: w("br.cert_title"),
      newVersionNote: w("br.new_version_note"),
      endBookWaits: w("br.end_book_waits"),
      notHandedIn: w("not_handed_in"),
      driveNote: w("br.drive_does_not_hand_in"),
      handedInDone: w("br.handed_in_done"),
    },
    setVersion: (v) => { job.set({ version: v }, true); },
  };
}
