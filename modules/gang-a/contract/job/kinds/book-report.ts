/** The report on a finished book: read anew, rendered, with a list of the sections without a result, and put on Drive (R69 to R71). */
import { z } from "zod";
import { EFFECT_RULES } from "../../effect/rules.ts";
import { PUPILS, TODAY } from "../../invented/class.ts";
import { endsTerm, termVolumes, type TermEnd } from "../../rules/term-end.ts";
import { CLINIC_KINDS, isFinished, type Verdict } from "../../vocabulary.ts";
import { job, type Fixture } from "../kind.ts";
import { digits, failed, main, objectOf, pupilDay, refusedOf, sha, show, text, toWhom } from "../parts.ts";

/** Drive finds the folder by the pupil's name, so the name is part of what goes out; it stays in the restricted store. */
const content = z.strictObject({ file: z.string().regex(/^[A-Za-z0-9._-]{1,80}\.pdf$/), sha256: sha, name: z.string().min(1).max(100), title: z.string().min(1).max(120), version: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,19}$/) });
type Content = z.infer<typeof content>;

const unitRow = z.object({
  key: z.string(),
  parent: z.string(),
  level: z.string(),
  title: z.string(),
  printed_no: z.string().optional().default(""),
  position: z.number().int().optional().default(0),
  page: z.number().int().optional().default(0),
  paper_no: z.string().optional().default(""),
});
const workRow = z.object({
  what: z.string(),
  key: z.string(),
  unit: z.string(),
  kind: z.string(),
  level: z.string(),
  state: z.string(),
  day: z.string(),
});
const editionBookRow = z.object({
  key: z.string(),
  title: z.string(),
  series: z.string().optional().default(""),
  grade: z.string().optional().default(""),
  term: z.number().int().optional().default(0),
  volume: z.number().int().optional().default(0),
});
const boardRow = z.object({
  part: z.string(),
  key: z.string(),
  kind: z.string().optional().default(""),
});
const pdfOk = z.looseObject({ outputPath: z.string(), sha256: sha, pages: z.number().nullable() });

const maybeDigits = z.union([digits, z.literal("")]);
const input = pupilDay.extend({ report: z.string().min(1), name: z.string(), title: z.string(), course: maybeDigits, book: maybeDigits });
const facts = z.object({
  report: objectOf({
    state: z.string(),
    missing: z.array(z.looseObject({ native_key: z.string() })),
    gaps_accepted: z.array(z.looseObject({ native_key: z.string() })).optional(),
    drive_file: z.string().optional(),
    submitted_on: z.string().optional(),
  }),
  student_book: objectOf({ state: z.string(), until_on: z.string().optional() }).optional(),
  units: z.array(unitRow).optional(),
  work: z.array(workRow).optional(),
  book_info: z.array(editionBookRow).optional(),
  board: z.array(boardRow).optional(),
  data: z.unknown().optional(),
  pdf: z.union([pdfOk, failed]).nullish(),
});
const edits = z.object({ go_on: z.boolean().default(false), version: z.string().default("v1") });
export type Input = z.infer<typeof input>;
export type Facts = z.infer<typeof facts>;
export type Edits = z.infer<typeof edits>;

export interface SmallUnitGap {
  key: string;
  parent: string;
  title: string;
  sectionsTotal: number;
  sectionsDone: number;
  openSections: string[];
  missingSections: string[];
  hasClinic: boolean;
  clinicUngraded: boolean;
  hasDailyBasic: boolean;
  hasDailyAdvanced: boolean;
  dailyAdvancedWaived: boolean;
  missingCount: number;
}
export interface BookGaps {
  smallUnits: SmallUnitGap[];
  hasBookTotal: boolean;
  hasUnitTotal: boolean;
  certificationRequired: boolean;
  hasCertification: boolean;
  missingUnitKeys: string[];
  openSectionKeys: string[];
}

const editionOf = (reportKey: string): string => {
  const cut = reportKey.indexOf("|");
  return cut >= 0 ? reportKey.slice(cut + 1) : "";
};
const sameKeys = (a: readonly string[], b: readonly string[]): boolean => {
  const sa = [...new Set(a)].sort();
  const sb = [...new Set(b)].sort();
  return sa.length === sb.length && sa.every((x, i) => x === sb[i]);
};

/** Pure gap computation per small unit and book total (R69, R71). */
export function computeBookGaps(
  units: readonly z.infer<typeof unitRow>[],
  work: readonly z.infer<typeof workRow>[],
  noAdvanced: boolean,
  volume: number,
  end: TermEnd = "unknown",
): BookGaps {
  const sorted = [...units].sort((a, b) => a.position - b.position || a.key.localeCompare(b.key));
  const smalls = sorted.filter((u) => u.level === "small");
  const sections = sorted.filter((u) => u.level === "section");
  const sectionState = new Map<string, string>();
  for (const w of work) if (w.what === "section") sectionState.set(w.unit, w.state);

  const clinicKeys: readonly string[] = CLINIC_KINDS;
  const openSectionKeys: string[] = [];
  const missingUnitKeys: string[] = [];

  const groups = smalls.length > 0
    ? smalls.map((s) => ({ key: s.key, parent: s.parent, title: s.title, kids: sections.filter((c) => c.parent === s.key) }))
    : sections.length > 0
      ? [{ key: sections[0]!.parent || sections[0]!.key, parent: "", title: sorted.find((u) => u.key === sections[0]!.parent)?.title ?? sections[0]!.title, kids: sections }]
      : [];

  const smallUnits: SmallUnitGap[] = groups.map((g) => {
    const scope = new Set([g.key, ...g.kids.map((k) => k.key)]);
    const inScope = work.filter((w) => scope.has(w.unit));
    const openSections: string[] = [];
    const missingSections: string[] = [];
    let sectionsDone = 0;

    for (const sec of g.kids) {
      const st = sectionState.get(sec.key) ?? "";
      const finished = st !== "" && isFinished(st as Verdict);
      if (finished) sectionsDone++;
      else {
        missingSections.push(sec.key);
        missingUnitKeys.push(sec.key);
        if (st === "open" || st === "assumed") openSections.push(sec.key);
      }
    }
    openSectionKeys.push(...openSections);

    const hasClinic = inScope.some((w) => (w.what === "sitting" && w.kind === "clinic" && w.state === "graded") || (w.what === "paper" && clinicKeys.includes(w.kind) && w.state === "marked"));
    const clinicUngraded = !hasClinic && inScope.some((w) => w.what === "sitting" && w.kind === "clinic" && w.state === "ungraded");
    const hasDailyBasic = inScope.some((w) => w.kind === "daily_test" && w.level === "basic" && ((w.what === "sitting" && w.state === "graded") || (w.what === "paper" && w.state === "marked")));
    const hasDailyAdvanced = inScope.some((w) => w.kind === "daily_test" && w.level === "advanced" && ((w.what === "sitting" && w.state === "graded") || (w.what === "paper" && w.state === "marked")));
    const missingCount = missingSections.length + (hasClinic ? 0 : 1) + (hasDailyBasic ? 0 : 1) + (noAdvanced || hasDailyAdvanced ? 0 : 1);

    return {
      key: g.key,
      parent: g.parent,
      title: g.title,
      sectionsTotal: g.kids.length,
      sectionsDone,
      openSections,
      missingSections,
      hasClinic,
      clinicUngraded,
      hasDailyBasic,
      hasDailyAdvanced,
      dailyAdvancedWaived: noAdvanced,
      missingCount,
    };
  });

  const hasBookTotal = work.some((w) => w.what === "sitting" && w.kind === "book_unit_test" && w.state === "graded");
  const hasUnitTotal = work.some((w) => w.what === "sitting" && w.kind === "lms_unit_test" && w.state === "graded");
  // Where the list of books does not say which volume ends the term, a second volume still calls for the test.
  const certificationRequired = end === "yes" || (end === "unknown" && volume === 2);
  const hasCertification = work.some((w) => w.what === "sitting" && w.kind === "certification" && w.state === "graded");

  return {
    smallUnits,
    hasBookTotal,
    hasUnitTotal,
    certificationRequired,
    hasCertification,
    missingUnitKeys,
    openSectionKeys,
  };
}

/** Encodes small-unit status flags as a compact token for view transport; decoded and localized by the model. */
const encodeFlags = (u: SmallUnitGap): string => [
  `s:${u.sectionsDone}/${u.sectionsTotal}`,
  u.hasClinic ? "c:ok" : u.clinicUngraded ? "c:ug" : "c:no",
  u.hasDailyBasic ? "b:ok" : "b:no",
  u.dailyAdvancedWaived ? "a:ex" : u.hasDailyAdvanced ? "a:ok" : "a:no",
].join(",");

const key = `${PUPILS.deneb.key}|ZZ02`;
const report = { key, revision: "r1", props: { state: "draft", missing: [] as { native_key: string }[] } };
const base: Fixture<Input, Facts, Edits> = {
  input: { student: PUPILS.deneb.key, lms: PUPILS.deneb.lms, day: TODAY, report: key, name: PUPILS.deneb.name, title: "Lantern 1-1", course: "900000001002", book: "900000002002" },
  facts: { report, pdf: { outputPath: "/tmp/invented/book-report.pdf", sha256: "8".repeat(64), pages: 4 } },
  edits: { go_on: false, version: "v1" },
  stops: [],
  effect: "drive",
  ends: "confirmed",
};

export default job<Input, Facts, Edits, Content>({
  id: "book_report",
  input,
  facts,
  edits,
  reads: (i, dir) => {
    const hasBookNo = i.course !== "" && i.book !== "";
    return [
      { name: "report", from: "object", type: "book_report", key: i.report },
      { name: "student_book", from: "object", type: "student_book", key: i.report },
      { name: "units", from: "store", fn: "sql_book", args: { edition: editionOf(i.report) } },
      { name: "work", from: "store", fn: "sql_book_work", args: { student: i.student, edition: editionOf(i.report) } },
      { name: "book_info", from: "store", fn: "sql_edition_book", args: { edition: editionOf(i.report) } },
      { name: "board", from: "store", fn: "sql_board", args: { students: [i.student], today: i.day, recent: i.day } },
      { name: "data", from: "op", call: () => (hasBookNo ? { op: "report.book", input: { student: i.lms, course: i.course, book: i.book, out: `${dir}/data.json` } } : null) },
      { name: "pdf", from: "op", call: () => (hasBookNo ? { op: "pdf.report", input: { input: `${dir}/data.json`, out: `${dir}/book-report.pdf`, type: "course_book" } } : null) },
    ];
  },
  derive: (i, f, e) => {
    const units = f.units ?? [];
    const work = f.work ?? [];
    const book = f.book_info?.[0];
    const noAdvanced = (f.board ?? []).some((r) => r.part === "exception" && r.kind === "daily_test_advanced");
    const gaps = computeBookGaps(units, work, noAdvanced, book?.volume ?? 0, book ? endsTerm(book, termVolumes()) : "unknown");
    const titleOf = new Map(units.map((u) => [u.key, u.title]));
    const parentOf = new Map(units.map((u) => [u.key, u.parent]));

    const reportMissing = f.report?.props.missing.map((m) => m.native_key) ?? [];
    // Use freshly computed gaps when book units are loaded so filled holes never linger from stale stored missing.
    const missingKeys = units.length > 0 ? gaps.missingUnitKeys : reportMissing;
    const acceptedKeys = f.report?.props.gaps_accepted?.map((m) => m.native_key) ?? [];
    const gapsAccepted = missingKeys.length > 0 && acceptedKeys.length > 0 && sameKeys(missingKeys, acceptedKeys)
      ? true
      : missingKeys.length > 0 && missingKeys.every((k) => acceptedKeys.includes(k));

    const hasBookNo = i.course !== "" && i.book !== "";
    const dataRefused = refusedOf(f.data);
    const pdfRefused = refusedOf(f.pdf);
    const pdfParsed = f.pdf && !pdfRefused ? pdfOk.safeParse(f.pdf).data ?? null : null;
    const file = pdfParsed ? pdfParsed.outputPath.slice(pdfParsed.outputPath.lastIndexOf("/") + 1) : "";
    const sha256 = pdfParsed?.sha256 ?? "";

    // Keep reviewed stops order: historical_key_unverified, book_report_missing, handed_in_already, sections_without_result, book_no_missing, file_missing.
    const stops: string[] = [];
    if (dataRefused === "historical_key_unverified" || pdfRefused === "historical_key_unverified") stops.push("historical_key_unverified");
    if (!f.report) stops.push("book_report_missing");
    if (f.report?.props.state === "submitted") stops.push("handed_in_already");
    // edu-ops makes a report with holes without a word; here he must have stored accept_gaps first (R70).
    if (missingKeys.length > 0 && !gapsAccepted) stops.push("sections_without_result");
    if (!hasBookNo) stops.push("book_no_missing");
    if (!pdfParsed) stops.push("file_missing");

    const beside = {
      bookState: f.student_book?.props.state ?? "",
      reportState: f.report?.props.state ?? "",
      driveFile: f.report?.props.drive_file ?? "",
      submittedOn: f.report?.props.submitted_on ?? "",
      bookNoMissing: !hasBookNo,
      missing: missingKeys.map((k) => ({ key: k, title: titleOf.get(k) ?? k, parent: parentOf.get(k) ?? "" })),
      accepted: acceptedKeys.map((k) => ({ key: k, title: titleOf.get(k) ?? k })),
      openSections: gaps.openSectionKeys.map((k) => ({ key: k, title: titleOf.get(k) ?? k, parent: parentOf.get(k) ?? "" })),
      smallUnits: gaps.smallUnits,
      hasBookTotal: gaps.hasBookTotal,
      hasUnitTotal: gaps.hasUnitTotal,
      certificationRequired: gaps.certificationRequired,
      hasCertification: gaps.hasCertification,
    };

    return {
      subject: i.student,
      student: i.student,
      thing: i.report,
      day: i.day,
      recipient: "drive:reports",
      base: "",
      decisions: [],
      sittings: [],
      content: { file, sha256, name: i.name, title: i.title, version: e.version },
      stops,
      beside,
    };
  },
  // Reviewed upload effect: do not touch.
  effects: [{
    kind: "drive", rule: EFFECT_RULES.drive, content,
    // No plan and no gate there; `sending` is the only guard.
    places: (e) => [{ name: e.content.file, sha256: e.content.sha256 }],
    prepare: () => [], found: () => ({ is: "ready", base: "", approve: "" }),
    act: (e) => ({ op: "drive.upload", input: { file: `${e.dir}/${e.content.file}`, name: e.content.name, title: e.content.title, version: e.content.version, day: e.day } }),
    gave: (a) => ({ file: z.looseObject({ driveFileId: z.string() }).safeParse(a).data?.driveFileId ?? "" }),
    look: () => [], looked: () => ({ is: "cannot_tell", why: "not_known_there" }),
  }],
  unseen: ["sha256"],
  view: (d, size) => {
    const b = d.beside as {
      bookState: string;
      reportState: string;
      bookNoMissing?: boolean;
      missing: { key: string; title: string; parent: string }[];
      accepted: { key: string; title: string }[];
      openSections: { key: string; title: string; parent: string }[];
      smallUnits: SmallUnitGap[];
      hasBookTotal: boolean;
      hasUnitTotal: boolean;
      certificationRequired: boolean;
      hasCertification: boolean;
    } | undefined;
    const blocks = [
      text("book", d.content.title),
      text("pupils", d.content.name),
      text("file", d.content.file),
      text("version", d.content.version),
      toWhom(d.recipient),
      ...(b?.bookNoMissing ? [text("br.book_no_missing", "")] : []),
      ...(b?.bookState ? [text("br.book_state", b.bookState)] : []),
      ...(b?.reportState ? [text("br.report_state", b.reportState)] : []),
      ...(b?.openSections.length ? [{ is: "list" as const, word: "br.open_sections", lines: b.openSections.map((x) => ({ key: x.key, text: x.title, choice: x.parent, mark: "open" as const })) }] : []),
      ...(b?.missing.length ? [{ is: "list" as const, word: "br.gaps", lines: b.missing.map((x) => ({ key: x.key, text: x.title, choice: x.parent, mark: "warn" as const })) }] : []),
      ...(b?.accepted.length ? [{ is: "list" as const, word: "br.gaps_accepted", lines: b.accepted.map((x) => ({ key: x.key, text: x.title, mark: "good" as const })) }] : []),
      ...(b?.smallUnits.length ? [{ is: "list" as const, word: "br.small_units", lines: b.smallUnits.map((u) => ({ key: u.key, text: u.title, kind: encodeFlags(u), choice: u.parent, mark: u.missingCount > 0 ? ("warn" as const) : ("good" as const) })) }] : []),
      {
        is: "list" as const,
        word: "br.totals",
        lines: [
          { key: "book_unit_test", text: "", kind: b?.hasBookTotal ? "graded" : "missing" },
          { key: "lms_unit_test", text: "", kind: b?.hasUnitTotal ? "graded" : "missing" },
        ],
      },
      ...(b?.certificationRequired ? [text(b.hasCertification ? "br.cert_ready" : "br.cert_missing", "")] : []),
    ];
    return show(size, "book_report", blocks, [main("put_on_drive", "request_effect", d.stops)]);
  },
  press: (_i, d, f) => ({ do: "request_effect", kind: "drive", subject: d.subject, student: d.student, thing: d.thing, day: d.day, recipient: d.recipient, content: d.content, base: d.base, papers: [], sheets_total: 0, sees: f.report ? [`book_report:${f.report.key}`] : [] }),
  fixtures: {
    ok: base,
    refused: { ...base, facts: { ...base.facts, report: { ...report, props: { ...report.props, missing: [{ native_key: "ZZ02|10|1" }] } } }, stops: ["sections_without_result"], ends: "refused" },
    // A file of this name is there already: the content is not compared, so he gives it a new version.
    drift: { ...base, edits: { go_on: true, version: "v1" }, ends: "refused" },
    unverified: { ...base, ends: "uncertain" },
  },
});
