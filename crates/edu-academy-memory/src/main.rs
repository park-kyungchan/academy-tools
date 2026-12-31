//! edu-academy-memory: a student's memory in the domain `academy_memory`, read
//! and written through the host's engine run as a process. See README.md.
mod engine;
mod import;
mod pii;
mod provenance;
mod pupils;
mod text;

use engine::{Engine, Found, Got, value};
use serde_json::{Map, Value, json};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, BTreeSet};
use std::time::{SystemTime, UNIX_EPOCH};
use text::{Entry, Section};

/// The schema the command writes through; its namespace keys every Id.
const SCHEMA: &str = include_str!("../../../ontology/academy-memory.schema.json");
/// The prefix of every request id the command makes.
const REQUEST_PREFIX: &str = "eam-";
/// The engine's limit on a request id.
const REQUEST_MAX: usize = 64;
/// The sum of every section budget of a brief on a version 5 store (6,000
/// bytes without `## grades`, on a version 4 store).
const BRIEF_MAX: usize = 6800;
/// The grades a brief prints and the bytes of their section and of one line.
const GRADES_FIRST: usize = 6;
const GRADES_BUDGET: usize = 800;
const GRADES_LINE_MAX: usize = 120;
/// The row cap of `sql_student_grades`.
const GRADES_SQL_LIMIT: usize = 200;
/// Maximum byte budget of `class-start` (strictly within 3 KB).
const CLASS_START_MAX: usize = 3000;
const CLASS_REMINDERS_BUDGET: usize = 280;
const CLASS_START_STUDENT_MIN: usize = 360;
const SLUG_MAX: usize = 32;
/// The live reads a lesson day needs, in this order.
const DUE_KINDS: [&str; 5] = [
    "dailyrecord",
    "prestudy",
    "section_results",
    "dailytest",
    "clinic",
];
/// The store passed to the engine when neither `--store` nor `EDU_ACADEMY_STORE` is set.
const DEFAULT_STORE: &str = "/var/lib/ontology-platform/academy";
const USAGE: &str = "edu-academy-memory [--store <path>] (brief <slug> | class-start <lesson_date> (<slug>... | --slot <slot>) | show <type> <key> | roster | due <slug> <lesson_date> | grades <slug> | inquiry log|approval-request|approve|decide|done|list | scan | import <directory> [--dry-run] | grade | student | surface | bind | unbind | observed | note | remind open|close | counsel prepare|result|close | day-close <lesson_date> <slug>...); see README.md";
const INQUIRY_LIST_MAX: usize = 4000;
const INQUIRY_LINE_MAX: usize = 130;
const INQUIRY_LOG_CONFLICT_RETRIES: usize = 20;

/// A refusal: one line {"error":{code,field,detail}} on standard error.
pub struct Refusal {
    pub code: String,
    field: String,
    detail: String,
    exit: i32,
}

impl Refusal {
    fn new(code: &str, field: &str, detail: &str) -> Self {
        Self {
            code: code.to_owned(),
            field: field.to_owned(),
            detail: detail.to_owned(),
            exit: 2,
        }
    }
    fn usage(field: &str, detail: &str) -> Self {
        Self::new("usage", field, detail)
    }
    fn invalid(field: &str, detail: &str) -> Self {
        Self::new("invalid_input", field, detail)
    }
    fn pii(field: &str) -> Self {
        Self::new(
            "pii_in_text",
            field,
            "inquiry text must not hold a phone number or the student's name",
        )
    }
    fn student_missing(slug: &str) -> Self {
        Self::new(
            "student_missing",
            "slug",
            &format!("no student {slug} in the store"),
        )
    }
    fn student_ambiguous(alias: &str, keys: &[String]) -> Self {
        let detail = if keys.is_empty() {
            format!("{alias} names more than one student in the store")
        } else {
            format!(
                "{alias} names more than one student in the store: {}",
                keys.join(", ")
            )
        };
        Self::new("student_ambiguous", "slug", &detail)
    }
    /// A number or a word that would name two pupils from this write on.
    fn student_known_already(field: &str, given: &str, word: &str) -> Self {
        Self::new(
            "student_known_already",
            field,
            &format!("{given} already leads to another student in the store: {word}"),
        )
    }
    /// A second number would tie the pupil to another one of the LMS.
    fn student_has_a_number(word: &str) -> Self {
        Self::new(
            "student_known_already",
            "student_id",
            &format!("{word} already has another number in the store"),
        )
    }
    fn no_key() -> Self {
        Self::new(
            "key_not_made",
            "slug",
            "no random bytes for the key of a new student",
        )
    }
    pub fn engine_missing(detail: &str) -> Self {
        Self {
            exit: 3,
            ..Self::new("engine_missing", "", detail)
        }
    }
    pub fn store_changed(from: u64, to: u64) -> Self {
        Self {
            exit: 3,
            ..Self::new(
                "store_changed",
                "",
                &format!("store schema changed from version {from} to {to}"),
            )
        }
    }
    /// The engine's refusal passed on with its own code.
    pub fn from_engine(answer: &Value) -> Self {
        let text = |name: &str| answer.get(name).and_then(Value::as_str).unwrap_or("");
        let failed: Vec<&str> = answer
            .get("failed")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .filter_map(Value::as_str)
            .collect();
        let detail = if !failed.is_empty() {
            format!("{}: {}", failed.join(", "), text("message"))
        } else if !text("rule").is_empty() {
            text("rule").to_owned()
        } else {
            text("message").to_owned()
        };
        Self::new(
            answer
                .get("code")
                .and_then(Value::as_str)
                .unwrap_or("refused"),
            text("field"),
            &detail,
        )
    }
    fn line(&self) -> String {
        json!({"error": {"code": self.code, "field": self.field, "detail": self.detail}})
            .to_string()
    }
}

struct Domain {
    namespace: Value,
    /// Every object type with its properties, in the schema's order of keys.
    types: BTreeMap<String, Vec<String>>,
    kinds: Vec<String>,
    provenances: Vec<String>,
    student_statuses: Vec<String>,
}

fn domain() -> Domain {
    // The schema is part of the build; a malformed one fails the tests.
    let schema: Value = serde_json::from_str(SCHEMA).unwrap_or(Value::Null);
    let types = schema
        .get("object_types")
        .and_then(Value::as_object)
        .map(|types| {
            types
                .iter()
                .map(|(name, ty)| {
                    let properties = ty
                        .get("properties")
                        .and_then(Value::as_object)
                        .map(|p| p.keys().cloned().collect())
                        .unwrap_or_default();
                    (name.clone(), properties)
                })
                .collect()
        })
        .unwrap_or_default();
    let values = |name: &str| -> Vec<String> {
        schema
            .pointer(&format!("/value_types/{name}/enum"))
            .and_then(Value::as_array)
            .map(|k| {
                k.iter()
                    .filter_map(Value::as_str)
                    .map(str::to_owned)
                    .collect()
            })
            .unwrap_or_default()
    };
    Domain {
        namespace: schema.get("namespace").cloned().unwrap_or(Value::Null),
        types,
        kinds: values("observation_kind"),
        provenances: values("provenance"),
        student_statuses: values("student_status"),
    }
}

fn main() {
    let code = match run() {
        Ok(code) => code,
        Err(refusal) => {
            eprintln!("{}", refusal.line());
            refusal.exit
        }
    };
    std::process::exit(code);
}

fn run() -> Result<i32, Refusal> {
    let mut args = Vec::new();
    for arg in std::env::args_os().skip(1) {
        args.push(
            arg.into_string()
                .map_err(|_| Refusal::usage("", "an argument is not UTF-8"))?,
        );
    }
    if args.as_slice() == ["--version"] {
        println!("{} {}", env!("CARGO_PKG_NAME"), env!("CARGO_PKG_VERSION"));
        return Ok(0);
    }
    let mut cli_store = None;
    if args.first().map(String::as_str) == Some("--store") {
        if args.len() < 2 {
            return Err(Refusal::usage("--store", "--store takes a path"));
        }
        cli_store = Some(args[1].clone());
        args.drain(..2);
    }
    let test_store = cli_store.as_deref().is_some_and(|p| p != DEFAULT_STORE);
    let store = match cli_store {
        Some(path) => Some(path),
        None => match std::env::var_os("EDU_ACADEMY_STORE") {
            Some(raw) => {
                let path = raw.into_string().map_err(|_| {
                    Refusal::usage("EDU_ACADEMY_STORE", "EDU_ACADEMY_STORE is not UTF-8")
                })?;
                if path.is_empty() {
                    Some(DEFAULT_STORE.to_owned())
                } else {
                    Some(path)
                }
            }
            None => Some(DEFAULT_STORE.to_owned()),
        },
    };
    let Some(command) = args.first().cloned() else {
        return Err(Refusal::usage("", USAGE));
    };
    let rest = &args[1..];
    let domain = domain();
    let engine = Engine::new(store, domain.namespace.clone());
    match command.as_str() {
        "brief" => brief(&engine, rest).map(|text| {
            print!("{text}");
            0
        }),
        "class-start" => class_start(&engine, rest).map(|text| {
            print!("{text}");
            0
        }),
        "show" => show(&engine, &domain, rest).map(|text| {
            print!("{text}");
            0
        }),
        "roster" => roster(&engine, rest).map(|text| {
            print!("{text}");
            0
        }),
        "due" => due(&engine, rest).map(|answer| {
            println!("{answer}");
            0
        }),
        "inquiry" => {
            if rest.first().map(String::as_str) == Some("list") {
                inquiry_list(&engine, &rest[1..]).map(|text| {
                    print!("{text}");
                    0
                })
            } else {
                inquiry_write(&engine, rest).map(|answer| {
                    println!("{answer}");
                    0
                })
            }
        }
        "scan" => scan(&engine, rest),
        "grade" => grade(&engine, rest, test_store).map(|answer| {
            println!("{answer}");
            0
        }),
        "grades" => grades(&engine, rest).map(|text| {
            print!("{text}");
            0
        }),
        "day-close" => {
            day_close(&engine, rest).map_err(|mut refusal| {
                // For day-close alone, exit 1 stands in the place of exit 2.
                if refusal.exit == 2 {
                    refusal.exit = 1;
                }
                refusal
            })
        }
        "import" => import::run(&engine, &domain, rest),
        _ => write_command(&engine, &domain, &command, rest).map(|answer| {
            println!("{answer}");
            0
        }),
    }
}

// ---------------------------------------------------------------- arguments

struct Args {
    positional: Vec<String>,
    options: BTreeMap<String, String>,
}

impl Args {
    fn parse(args: &[String], allowed: &[&str], positional: &[&str]) -> Result<Self, Refusal> {
        let mut parsed = Self {
            positional: Vec::new(),
            options: BTreeMap::new(),
        };
        let mut iter = args.iter();
        while let Some(arg) = iter.next() {
            if let Some(name) = arg.strip_prefix("--") {
                if !allowed.contains(&name) {
                    return Err(Refusal::usage(arg, &format!("unknown option {arg}")));
                }
                let value = iter
                    .next()
                    .ok_or_else(|| Refusal::usage(arg, &format!("{arg} takes a value")))?;
                if parsed
                    .options
                    .insert(name.to_owned(), value.clone())
                    .is_some()
                {
                    return Err(Refusal::usage(arg, &format!("{arg} is given twice")));
                }
            } else {
                parsed.positional.push(arg.clone());
            }
        }
        if parsed.positional.len() != positional.len() {
            return Err(Refusal::usage(
                "",
                &format!("expected the arguments <{}>", positional.join("> <")),
            ));
        }
        Ok(parsed)
    }
    fn opt(&self, name: &str) -> Option<&str> {
        self.options.get(name).map(String::as_str)
    }
    fn required(&self, name: &str) -> Result<&str, Refusal> {
        self.opt(name)
            .ok_or_else(|| Refusal::usage(&format!("--{name}"), &format!("--{name} is required")))
    }
}

fn is_valid_slug(slug: &str) -> bool {
    let allowed = |c: char| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-');
    !slug.is_empty() && slug.len() <= SLUG_MAX && slug.chars().all(allowed)
}

fn check_slug(slug: &str, field: &str) -> Result<(), Refusal> {
    if !is_valid_slug(slug) {
        return Err(Refusal::invalid(
            field,
            "1 to 32 bytes of ASCII letters, digits, '.', '_' and '-'",
        ));
    }
    Ok(())
}

fn digits(text: &str, at: std::ops::Range<usize>) -> bool {
    text.get(at)
        .is_some_and(|d| d.bytes().all(|b| b.is_ascii_digit()))
}

fn number(text: &str, at: std::ops::Range<usize>) -> u32 {
    text.get(at)
        .and_then(|d| d.parse().ok())
        .unwrap_or(u32::MAX)
}

fn is_date(text: &str) -> bool {
    text.len() == 10
        && digits(text, 0..4)
        && &text[4..5] == "-"
        && digits(text, 5..7)
        && &text[7..8] == "-"
        && digits(text, 8..10)
        && (1..=12).contains(&number(text, 5..7))
        && (1..=31).contains(&number(text, 8..10))
}

fn check_date(text: &str, field: &str) -> Result<(), Refusal> {
    if is_date(text) {
        Ok(())
    } else {
        Err(Refusal::invalid(field, "a date YYYY-MM-DD"))
    }
}

fn check_utc(text: &str, field: &str) -> Result<(), Refusal> {
    let ok = text.len() == 20
        && text.is_ascii()
        && is_date(&text[..10])
        && &text[10..11] == "T"
        && digits(text, 11..13)
        && &text[13..14] == ":"
        && digits(text, 14..16)
        && &text[16..17] == ":"
        && digits(text, 17..19)
        && &text[19..20] == "Z"
        && number(text, 11..13) < 24
        && number(text, 14..16) < 60
        && number(text, 17..19) < 60;
    if ok {
        Ok(())
    } else {
        Err(Refusal::invalid(field, "a UTC time YYYY-MM-DDTHH:MM:SSZ"))
    }
}

/// Days from 1970-01-01 to a valid `YYYY-MM-DD` (proleptic Gregorian).
fn days_from_civil(date: &str) -> i64 {
    let (y, m, d) = (
        i64::from(number(date, 0..4)),
        i64::from(number(date, 5..7)),
        i64::from(number(date, 8..10)),
    );
    let y = if m <= 2 { y - 1 } else { y };
    let era = y.div_euclid(400);
    let yoe = y - era * 400;
    let doy = (153 * (if m > 2 { m - 3 } else { m + 9 }) + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe - 719_468
}

/// Seconds since the epoch of a UTC time `YYYY-MM-DDTHH:MM:SSZ` already checked.
fn utc_seconds(at: &str) -> i64 {
    days_from_civil(&at[..10]) * 86_400
        + i64::from(number(at, 11..13)) * 3_600
        + i64::from(number(at, 14..16)) * 60
        + i64::from(number(at, 17..19))
}

/// A reading made before the lesson date's start in Asia/Seoul (UTC+9, no
/// daylight saving) cannot count as that lesson's read.
fn check_not_before_lesson(at: &str, date: &str) -> Result<(), Refusal> {
    let start = days_from_civil(date) * 86_400 - 9 * 3_600;
    if utc_seconds(at) < start {
        Err(Refusal::new(
            "observed_before_lesson_date",
            "--at",
            &format!("--at is before {date}T00:00:00+09:00, the start of the lesson date"),
        ))
    } else {
        Ok(())
    }
}

fn check_digits(text: &str, field: &str) -> Result<(), Refusal> {
    if (1..=32).contains(&text.len()) && text.bytes().all(|b| b.is_ascii_digit()) {
        Ok(())
    } else {
        Err(Refusal::invalid(field, "1 to 32 digits"))
    }
}

/// A text given as is, or as @file by the file's contents.
fn content(given: &str, field: &str) -> Result<String, Refusal> {
    match given.strip_prefix('@') {
        Some(path) => read_file(path, field),
        None => Ok(given.to_owned()),
    }
}

/// A text that must be given as @file.
fn file_content(given: &str, field: &str) -> Result<String, Refusal> {
    match given.strip_prefix('@') {
        Some(path) => read_file(path, field),
        None => Err(Refusal::usage(field, &format!("{field} takes @<file>"))),
    }
}

fn read_file(path: &str, field: &str) -> Result<String, Refusal> {
    let bytes = std::fs::read(path)
        .map_err(|e| Refusal::invalid(field, &format!("cannot read the file: {}", e.kind())))?;
    String::from_utf8(bytes).map_err(|_| Refusal::invalid(field, "the file is not UTF-8"))
}

/// Civil date `(year, month, day)` from days since 1970-01-01 (proleptic Gregorian).
fn civil_from_days(days: i64) -> (i64, i64, i64) {
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = yoe + era * 400 + i64::from(month <= 2);
    (year, month, day)
}

/// The clock's UTC time YYYY-MM-DDTHH:MM:SSZ.
fn utc_now() -> String {
    let seconds = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_secs());
    let days = i64::try_from(seconds / 86_400).unwrap_or(0);
    let of_day = seconds % 86_400;
    let (year, month, day) = civil_from_days(days);
    format!(
        "{year:04}-{month:02}-{day:02}T{:02}:{:02}:{:02}Z",
        of_day / 3600,
        of_day / 60 % 60,
        of_day % 60
    )
}

/// Today's date YYYY-MM-DD in Asia/Seoul (UTC+9, no daylight saving).
fn seoul_today() -> String {
    let seconds = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_secs());
    let seoul_seconds = seconds.saturating_add(9 * 3_600);
    let days = i64::try_from(seoul_seconds / 86_400).unwrap_or(0);
    let (year, month, day) = civil_from_days(days);
    format!("{year:04}-{month:02}-{day:02}")
}

// ---------------------------------------------------------------- reads

fn field(fields: &Map<String, Value>, name: &str) -> String {
    engine::text(fields, name).unwrap_or_default()
}

fn field_or_none(fields: &Map<String, Value>, name: &str) -> String {
    engine::text(fields, name).unwrap_or_else(|| "none".to_owned())
}

fn student_of(engine: &Engine, slug: &str) -> Result<Got, Refusal> {
    check_slug(slug, "slug")?;
    engine
        .get("student", slug)?
        .ok_or_else(|| Refusal::student_missing(slug))
}

/// A book number in numeric order.
fn book_order(found: &Found) -> (usize, String, String) {
    let number = field(&found.fields, "book_no");
    (number.len(), number, found.key.clone())
}

fn active_bindings(engine: &Engine, slug: &str) -> Result<Vec<Found>, Refusal> {
    let student = engine.id("student", slug);
    let mut bindings = engine.search(
        "textbook_binding",
        json!({"all": [{"eq": ["student", student]}, {"eq": ["status", "active"]}]}),
    )?;
    bindings.sort_by_key(book_order);
    Ok(bindings)
}

/// Newest first by the property, then by key (keeps every row so callers
/// count what was left out instead of cutting silently).
fn sort_newest(mut found: Vec<Found>, by: &str) -> Vec<Found> {
    found.sort_by(|a, b| (field(&b.fields, by), &b.key).cmp(&(field(&a.fields, by), &a.key)));
    found
}

/// True total grades of a student when `sql_student_grades` may have hit its
/// row cap (`GRADES_SQL_LIMIT`).
fn grades_total(engine: &Engine, slug: &str, returned: usize) -> Result<usize, Refusal> {
    if returned < GRADES_SQL_LIMIT {
        return Ok(returned);
    }
    let id = engine.id("student", slug);
    let total = engine
        .search("assessment_grade", json!({"eq": ["student", id]}))?
        .len();
    Ok(total.max(returned))
}

/// The rows of `sql_student_grades`, or `None` on a store where the engine
/// refuses the function (`unknown_function`: before version 5).
fn grade_rows(engine: &Engine, slug: &str) -> Result<Option<Vec<Value>>, Refusal> {
    match engine.student_grades(slug) {
        Ok(rows) => Ok(Some(rows)),
        Err(refusal) if refusal.code == "unknown_function" => Ok(None),
        Err(refusal) => Err(refusal),
    }
}

/// A text column of a function row; an absent column is empty.
fn column<'a>(row: &'a Value, name: &str) -> &'a str {
    row.get(name).and_then(Value::as_str).unwrap_or("")
}

/// A column for a brief line: `-` when empty.
fn dash(text: &str) -> &str {
    if text.is_empty() { "-" } else { text }
}

/// One grade of a brief: the keys, the scores and the state in the prefix, the
/// label (cut first) as the text. Unchecked server scores (`not_confirmed`, or
/// legacy v5 `server_only`) are shown as `not confirmed`, never as final.
fn grade_entry(row: &Value) -> Entry {
    let keys = format!("{}/{}", column(row, "ass_no"), column(row, "testing_no"));
    let server = dash(column(row, "server_score"));
    let date = dash(column(row, "taken_date"));
    let prefix = match column(row, "grade_state") {
        "final" => format!(
            "- {keys} final {} teacher_confirmed | server {server} reference | {date}: ",
            dash(column(row, "final_score"))
        ),
        "written_pending" => {
            format!("- {keys} 서술형 채점 대기 | server {server} reference | {date}: ")
        }
        "no_written" => format!("- {keys} server {server} no_written | {date}: "),
        _ => format!("- {keys} not confirmed | server {server} reference | {date}: "),
    };
    Entry::new(prefix, dash(column(row, "test_label")))
}

/// Normalize a legacy v5 `server_only` row (written items unchecked) to
/// `not_confirmed` with an empty `score_of_record`, so even on a v5 store no
/// unconfirmed server score is presented as final.
fn normalize_grade_row(mut row: Value) -> Value {
    if row.get("grade_state").and_then(Value::as_str) == Some("server_only") {
        row["grade_state"] = json!("not_confirmed");
        row["score_of_record"] = json!("");
    }
    row
}

/// Every open reminder in the store, sorted by key.
fn open_reminders_all(engine: &Engine) -> Result<Vec<Found>, Refusal> {
    let mut reminders = engine.search("reminder", json!({"eq": ["status", "open"]}))?;
    reminders.sort_by(|a, b| a.key.cmp(&b.key));
    Ok(reminders)
}

/// Filter pre-fetched open reminders for one student (optionally including
/// class-wide reminders where `student` is absent).
fn reminders_for(all: &[Found], slug: &str, include_class: bool) -> Vec<Found> {
    all.iter()
        .filter(|r| match engine::text(&r.fields, "student") {
            None => include_class,
            Some(owner) => owner == slug,
        })
        .map(|r| Found {
            key: r.key.clone(),
            fields: r.fields.clone(),
        })
        .collect()
}

/// Shared memory bundle read by both `brief` and `class-start`.
struct StudentMemory {
    student: Got,
    bindings: Vec<Found>,
    observations: Vec<Found>,
    notes: Vec<Found>,
    reminders: Vec<Found>,
    counselings: Vec<Found>,
    inquiries: Option<Vec<Found>>,
    grades: Option<Vec<Value>>,
}

/// Collect a student's memory in `brief`'s exact call order. When
/// `shared_reminders` is `Some`, reuses the pre-fetched open reminders and
/// keeps only the student's own (class reminders are rendered once by caller).
fn collect_student_memory(
    engine: &Engine,
    slug: &str,
    shared_reminders: Option<&[Found]>,
) -> Result<StudentMemory, Refusal> {
    let student = student_of(engine, slug)?;
    let id = engine.id("student", slug);
    let bindings = active_bindings(engine, slug)?;
    let observations = sort_newest(
        engine.search("observation", json!({"eq": ["student", id]}))?,
        "observed_at",
    );
    let notes = sort_newest(
        engine.search("lesson_note", json!({"eq": ["student", id]}))?,
        "lesson_date",
    );
    let reminders = match shared_reminders {
        Some(all) => reminders_for(all, slug, false),
        None => reminders_for(&open_reminders_all(engine)?, slug, true),
    };
    let counselings = sort_newest(
        engine.search("counseling", json!({"eq": ["student", id]}))?,
        "date",
    );
    let inquiries = match engine.search(
        "inquiry",
        json!({"all": [
            {"eq": ["student", id]},
            {"in": ["state", ["open", "pending_approval", "accepted"]]}
        ]}),
    ) {
        Ok(mut found) => {
            sort_inquiries(&mut found);
            Some(found)
        }
        Err(refusal) if refusal.code == "unavailable" => None,
        Err(refusal) => return Err(refusal),
    };
    let grades = grade_rows(engine, slug)?;
    Ok(StudentMemory {
        student,
        bindings,
        observations,
        notes,
        reminders,
        counselings,
        inquiries,
        grades,
    })
}

/// Today's observed kinds and the missing kinds from `DUE_KINDS`, reused by
/// both `due` and `class-start` (caller passes observations of the target date).
fn due_from_observations(observations: &[&Found]) -> (Vec<(String, String)>, Vec<&'static str>) {
    let mut have: Vec<(String, String)> = observations
        .iter()
        .map(|o| (field(&o.fields, "observed_at"), field(&o.fields, "kind")))
        .collect();
    have.sort();
    let kinds: BTreeSet<&str> = have.iter().map(|(_, kind)| kind.as_str()).collect();
    let due: Vec<&str> = DUE_KINDS
        .into_iter()
        .filter(|k| !kinds.contains(k))
        .collect();
    (have, due)
}

/// The `written_pending` rows formatted as `due`'s `written_grading` array.
fn written_grading_rows(rows: &[Value]) -> Vec<Value> {
    rows.iter()
        .filter(|row| column(row, "grade_state") == "written_pending")
        .map(|row| {
            json!({
                "ass_no": column(row, "ass_no"),
                "testing_no": column(row, "testing_no"),
                "test_label": column(row, "test_label"),
                "taken_date": column(row, "taken_date"),
                "server_score": column(row, "server_score"),
            })
        })
        .collect()
}

fn brief(engine: &Engine, args: &[String]) -> Result<String, Refusal> {
    let args = Args::parse(args, &[], &["slug"])?;
    let slug = args.positional[0].as_str();
    check_slug(slug, "slug")?;
    let slug = engine.pupil(slug)?;
    let slug = slug.as_str();
    let mem = collect_student_memory(engine, slug, None)?;
    let StudentMemory {
        student,
        bindings,
        observations,
        notes,
        reminders,
        counselings,
        inquiries,
        grades,
    } = mem;
    let grade_total = match &grades {
        Some(rows) => Some(grades_total(engine, slug, rows.len())?),
        None => None,
    };

    let fields = &student.fields;
    let mut card = vec![Entry::new("slug: ", slug)];
    for name in [
        "name",
        "status",
        "class_slot",
        "student_id",
        "course_id",
        "membership_id",
    ] {
        if let Some(v) = engine::text(fields, name) {
            card.push(Entry::new(format!("{name}: "), v));
        }
    }
    card.push(Entry::new(
        "memory_as_of: ",
        field_or_none(fields, "memory_as_of"),
    ));
    for name in ["updated_at", "surface"] {
        if let Some(v) = engine::text(fields, name) {
            card.push(Entry::new(format!("{name}: "), v));
        }
    }
    let bindings: Vec<Entry> = bindings
        .iter()
        .map(|b| {
            Entry::new(
                format!(
                    "- book_no={} course_key={} label=",
                    field(&b.fields, "book_no"),
                    field_or_none(&b.fields, "course_key")
                ),
                field_or_none(&b.fields, "book_label"),
            )
        })
        .collect();
    let observations: Vec<Entry> = observations
        .iter()
        .map(|o| {
            Entry::new(
                format!(
                    "- {} {} {}: ",
                    field(&o.fields, "kind"),
                    field(&o.fields, "lesson_date"),
                    field(&o.fields, "observed_at")
                ),
                field(&o.fields, "summary"),
            )
        })
        .collect();
    let notes: Vec<Entry> = notes
        .iter()
        .map(|n| {
            Entry::new(
                format!(
                    "- {} {}: ",
                    field(&n.fields, "lesson_date"),
                    field(&n.fields, "provenance")
                ),
                field(&n.fields, "text"),
            )
        })
        .collect();
    let reminders: Vec<Entry> = reminders
        .iter()
        .map(|r| {
            let whose = if value(&r.fields, "student").is_some() {
                "student"
            } else {
                "class"
            };
            let due = engine::text(&r.fields, "due")
                .map(|d| format!(" due {d}"))
                .unwrap_or_default();
            Entry::new(
                format!("- {} ({whose}){due}: ", r.key),
                field(&r.fields, "text"),
            )
        })
        .collect();
    let counselings: Vec<Entry> = counselings
        .iter()
        .map(|c| {
            Entry::new(
                format!(
                    "- {} {}: ",
                    field(&c.fields, "date"),
                    field(&c.fields, "status")
                ),
                field_or_none(&c.fields, "purpose"),
            )
        })
        .collect();

    let inquiry_entries: Option<Vec<Entry>> = inquiries.as_ref().map(|list| {
        let slug_prefix = format!("{slug}|");
        list.iter()
            .map(|q| {
                let short_key = q.key.strip_prefix(&slug_prefix).unwrap_or(&q.key);
                Entry::new(
                    format!(
                        "- {short_key} {} {} {}: ",
                        field(&q.fields, "state"),
                        field(&q.fields, "topic"),
                        field(&q.fields, "asker_role")
                    ),
                    pii::redact_phones(&field(&q.fields, "summary")),
                )
            })
            .collect()
    });

    let bindings_hint = format!("due {slug} <date>");
    let inquiries_hint = format!("inquiry list --student {slug}");
    let grades_hint = match grade_total {
        Some(total) if total > GRADES_SQL_LIMIT => {
            format!("grades {slug}; ont search assessment_grade")
        }
        _ => format!("grades {slug}"),
    };
    struct BriefSection<'a> {
        heading: &'a str,
        budget: usize,
        bound: Option<usize>,
        entries: &'a [Entry],
        first: usize,
        total: usize,
        more_hint: Option<&'a str>,
    }
    let mut sections: Vec<BriefSection<'_>> = vec![
        BriefSection {
            heading: "## student",
            budget: 1000,
            bound: None,
            entries: &card,
            first: card.len(),
            total: card.len(),
            more_hint: None,
        },
        BriefSection {
            heading: "## bindings (active)",
            budget: 700,
            bound: Some(160),
            entries: &bindings,
            first: bindings.len(),
            total: bindings.len(),
            more_hint: Some(&bindings_hint),
        },
        BriefSection {
            heading: "## observations (12 newest)",
            budget: 2000,
            bound: Some(180),
            entries: &observations,
            first: 12,
            total: observations.len(),
            more_hint: Some("ont search observation"),
        },
        BriefSection {
            heading: "## notes (3 newest)",
            budget: 1200,
            bound: Some(370),
            entries: &notes,
            first: 3,
            total: notes.len(),
            more_hint: Some("ont search lesson_note"),
        },
        BriefSection {
            heading: "## reminders (open)",
            budget: 400,
            bound: Some(110),
            entries: &reminders,
            first: reminders.len(),
            total: reminders.len(),
            more_hint: Some("ont search reminder"),
        },
        BriefSection {
            heading: "## counselings (2 newest)",
            budget: 300,
            bound: Some(120),
            entries: &counselings,
            first: 2,
            total: counselings.len(),
            more_hint: Some("ont search counseling"),
        },
    ];
    if let Some(entries) = &inquiry_entries {
        sections.push(BriefSection {
            heading: "## inquiries (open)",
            budget: 400,
            bound: Some(INQUIRY_LINE_MAX),
            entries,
            first: entries.len(),
            total: entries.len(),
            more_hint: Some(&inquiries_hint),
        });
    }
    // The grades come after the notes; a store before version 5 has none.
    let grade_entries: Option<Vec<Entry>> = grades
        .as_ref()
        .map(|rows| rows.iter().map(grade_entry).collect());
    if let (Some(entries), Some(total)) = (&grade_entries, grade_total) {
        sections.insert(
            4,
            BriefSection {
                heading: "## grades (6 first)",
                budget: GRADES_BUDGET,
                bound: Some(GRADES_LINE_MAX),
                entries,
                first: GRADES_FIRST,
                total,
                more_hint: Some(&grades_hint),
            },
        );
    }
    let mut out = String::new();
    for (index, item) in sections.into_iter().enumerate() {
        let section = Section {
            heading: item.heading,
            budget: item.budget,
            bound: item.bound,
            separated: index > 0,
            more_hint: item.more_hint,
        };
        let rendered = if item.total > item.entries.len() {
            text::render_first_total(&section, item.entries, item.first, item.total)
        } else if item.first < item.entries.len() {
            text::render_first(&section, item.entries, item.first)
        } else {
            text::render(&section, item.entries)
        };
        out.push_str(&rendered);
    }
    debug_assert!(out.len() <= BRIEF_MAX);
    out.truncate(BRIEF_MAX.min(out.len()));
    Ok(out)
}

fn ends_with_ascii_word(text: &str, word: &str) -> bool {
    let Some(rest) = text.strip_suffix(word) else {
        return false;
    };
    rest.chars()
        .last()
        .is_none_or(|c| !c.is_ascii_alphanumeric())
}

fn is_previous_hw_marker(before_lower: &str) -> bool {
    let trimmed = before_lower.trim_end_matches([' ', '\t', '_', '-']);
    ["지난", "이전", "기존", "직전"]
        .iter()
        .any(|w| trimmed.ends_with(w))
        || ["previous", "prior", "prev"]
            .iter()
            .any(|w| ends_with_ascii_word(trimmed, w))
}

fn hw_marker_start(before_lower: &str, pos: usize) -> usize {
    if before_lower.ends_with('[') {
        return pos - 1;
    }
    for prefix in ["새 ", "다음 ", "오늘 ", "이번 "] {
        if before_lower.ends_with(prefix) {
            return pos - prefix.len();
        }
    }
    for prefix in ["new ", "next "] {
        if ends_with_ascii_word(before_lower, prefix) {
            return pos - prefix.len();
        }
    }
    pos
}

/// Extract homework text (Korean `숙제` or ASCII `homework`) from a dailyrecord
/// summary or lesson note, keeping everything from the homework marker onward
/// so the line bound counts any cut with `… (+<n> bytes)` instead of dropping
/// lines or items silently. Previous-homework checks (`지난 숙제`,
/// `previous homework`, etc.) are skipped so they are not mistaken for the
/// newly assigned homework.
fn extract_hw_segment(raw: &str) -> Option<String> {
    let lower = raw.to_ascii_lowercase();
    debug_assert_eq!(lower.len(), raw.len());
    let mut positions: Vec<usize> = lower
        .match_indices("숙제")
        .chain(lower.match_indices("homework"))
        .map(|(pos, _)| pos)
        .collect();
    positions.sort_unstable();
    for pos in positions {
        let before = &lower[..pos];
        if is_previous_hw_marker(before) {
            continue;
        }
        let start = hw_marker_start(before, pos);
        let tail = raw[start..].trim();
        if !tail.is_empty() {
            return Some(text::flat(tail));
        }
    }
    None
}

/// Best available last-homework line from existing `dailyrecord` observations
/// and `lesson_note` objects that actually hold homework. Orders by
/// `lesson_date` then `observed_at` (or `written_at`), preferring dates
/// strictly before `date` over `date` itself, and returns `None` when no
/// record holds homework so `class-start` reports `unknown` and `no prior hw`.
fn last_homework(observations: &[Found], notes: &[Found], date: &str) -> Option<String> {
    let pick = |strict: bool| -> Option<String> {
        let date_ok = |d: &str| if strict { d < date } else { d <= date };
        let best_obs = observations
            .iter()
            .filter(|o| engine::text(&o.fields, "kind").as_deref() == Some("dailyrecord"))
            .filter_map(|o| {
                let d = engine::text(&o.fields, "lesson_date")?;
                if !date_ok(&d) {
                    return None;
                }
                let hw = extract_hw_segment(&field(&o.fields, "summary"))?;
                let at = field(&o.fields, "observed_at");
                Some((d, at, o.key.as_str(), hw))
            })
            .max_by(|a, b| (&a.0, &a.1, a.2).cmp(&(&b.0, &b.1, b.2)));
        let best_note = notes
            .iter()
            .filter_map(|n| {
                let d = engine::text(&n.fields, "lesson_date")?;
                if !date_ok(&d) {
                    return None;
                }
                let hw = extract_hw_segment(&field(&n.fields, "text"))?;
                let at = field(&n.fields, "written_at");
                Some((d, at, n.key.as_str(), hw))
            })
            .max_by(|a, b| (&a.0, &a.1, a.2).cmp(&(&b.0, &b.1, b.2)));
        match (best_obs, best_note) {
            (Some((od, _, _, oseg)), Some((nd, _, _, nseg))) => {
                if od >= nd {
                    Some(format!("[{od} dailyrecord] {oseg}"))
                } else {
                    Some(format!("[{nd} note] {nseg}"))
                }
            }
            (Some((od, _, _, oseg)), None) => Some(format!("[{od} dailyrecord] {oseg}")),
            (None, Some((nd, _, _, nseg))) => Some(format!("[{nd} note] {nseg}")),
            (None, None) => None,
        }
    };
    pick(true).or_else(|| pick(false))
}

/// Format a compact summary of open points (reminders, inquiries, unclosed
/// counselings, pending written grades) for one student in `class-start`.
fn class_start_open_points(slug: &str, mem: &StudentMemory, written_pending: usize) -> String {
    let mut parts: Vec<String> = Vec::new();
    if !mem.reminders.is_empty() {
        let first = &mem.reminders[0];
        let extra = if mem.reminders.len() > 1 {
            format!(" +{} more", mem.reminders.len() - 1)
        } else {
            String::new()
        };
        parts.push(format!(
            "{} rem ({}{})",
            mem.reminders.len(),
            first.key,
            extra
        ));
    }
    if let Some(inquiries) = &mem.inquiries
        && !inquiries.is_empty()
    {
        let slug_prefix = format!("{slug}|");
        let first = &inquiries[0];
        let short_key = first.key.strip_prefix(&slug_prefix).unwrap_or(&first.key);
        let extra = if inquiries.len() > 1 {
            format!(" +{} more", inquiries.len() - 1)
        } else {
            String::new()
        };
        parts.push(format!(
            "{} inq ({short_key} {}{extra})",
            inquiries.len(),
            field(&first.fields, "state")
        ));
    }
    let open_counselings: Vec<&Found> = mem
        .counselings
        .iter()
        .filter(|c| {
            matches!(
                engine::text(&c.fields, "status").as_deref(),
                Some("prepared" | "held")
            )
        })
        .collect();
    if !open_counselings.is_empty() {
        let latest = open_counselings[0];
        let extra = if open_counselings.len() > 1 {
            format!(" +{} more", open_counselings.len() - 1)
        } else {
            String::new()
        };
        parts.push(format!(
            "{} counsel ({} {}{extra})",
            open_counselings.len(),
            field(&latest.fields, "date"),
            field(&latest.fields, "status")
        ));
    }
    if written_pending > 0 {
        parts.push(format!("{written_pending} written_pending"));
    }
    if parts.is_empty() {
        "none".to_owned()
    } else {
        parts.join("; ")
    }
}

/// Format what is not yet known for one student in `class-start`.
fn class_start_unknown(
    mem: &StudentMemory,
    grade_total: Option<usize>,
    due_kinds: &[&str],
    has_hw: bool,
) -> String {
    let mut items: Vec<String> = Vec::new();
    if engine::text(&mem.student.fields, "memory_as_of").is_none() {
        items.push("no day-close".to_owned());
    }
    if mem.bindings.is_empty() {
        items.push("no active binding".to_owned());
    }
    if !has_hw {
        items.push("no prior hw".to_owned());
    }
    if !due_kinds.is_empty() {
        items.push(format!("{} reads due", due_kinds.len()));
    }
    match (&mem.grades, grade_total) {
        (Some(rows), Some(total)) => {
            let unconfirmed = rows
                .iter()
                .filter(|r| matches!(column(r, "grade_state"), "not_confirmed" | "server_only"))
                .count();
            if unconfirmed > 0 {
                items.push(format!("{unconfirmed} grades not confirmed"));
            }
            if total > rows.len() {
                items.push(format!(
                    "+{} more grades past {} cap (ont search assessment_grade)",
                    total - rows.len(),
                    GRADES_SQL_LIMIT
                ));
            }
        }
        _ => items.push("grades unavailable (v4)".to_owned()),
    }
    if items.is_empty() {
        "none".to_owned()
    } else {
        items.join("; ")
    }
}

/// `class-start <lesson_date> (<slug>... | --slot <slot>)`: one-call class
/// start for 3 to 6 students within 3 KB, reusing `brief` and `due`.
fn class_start(engine: &Engine, args: &[String]) -> Result<String, Refusal> {
    let usage = "class-start <lesson_date> (<slug>... | --slot <slot>)";
    let Some((date, rest)) = args.split_first() else {
        return Err(Refusal::usage("", usage));
    };
    if date.starts_with("--") || rest.is_empty() {
        return Err(Refusal::usage("", usage));
    }
    check_date(date, "lesson_date")?;

    let slugs: Vec<String> = if rest.first().map(String::as_str) == Some("--slot") {
        if rest.len() != 2 {
            return Err(Refusal::usage("--slot", usage));
        }
        let slot = rest[1].as_str();
        if slot.is_empty() {
            return Err(Refusal::invalid("--slot", "a slot is not empty"));
        }
        let mut found: Vec<String> = engine
            .search(
                "student",
                json!({"in": ["status", ["active", "onboarding"]]}),
            )?
            .into_iter()
            .filter(|s| engine::text(&s.fields, "class_slot").as_deref() == Some(slot))
            .map(|s| s.key)
            .collect();
        found.sort();
        if found.is_empty() {
            return Err(Refusal::new(
                "student_missing",
                "--slot",
                &format!("no active or onboarding student in slot {slot}"),
            ));
        }
        found
    } else {
        if rest.iter().any(|a| a.starts_with("--")) {
            return Err(Refusal::usage("", usage));
        }
        for slug in rest {
            check_slug(slug, "slug")?;
        }
        // One that is missing is refused at their turn, if the space reaches it.
        rest.iter()
            .map(|slug| Ok(engine.find_pupil(slug)?.unwrap_or_else(|| slug.clone())))
            .collect::<Result<_, Refusal>>()?
    };

    let all_open_reminders = open_reminders_all(engine)?;
    let class_reminders: Vec<Entry> = all_open_reminders
        .iter()
        .filter(|r| value(&r.fields, "student").is_none())
        .map(|r| {
            let due = engine::text(&r.fields, "due")
                .map(|d| format!(" due {d}"))
                .unwrap_or_default();
            Entry::new(format!("- {}{due}: ", r.key), field(&r.fields, "text"))
        })
        .collect();

    let mut out = format!("## class-start {date} ({} students)\n", slugs.len());
    if !class_reminders.is_empty() {
        let section = Section {
            heading: "## class reminders",
            budget: CLASS_REMINDERS_BUDGET,
            bound: Some(100),
            separated: true,
            more_hint: Some("ont search reminder"),
        };
        out.push_str(&text::render(&section, &class_reminders));
    }

    let more_marker =
        |count: usize| format!("\n(+{count} more; brief <slug> or class-start {date} <slugs>)\n");
    for (index, slug) in slugs.iter().enumerate() {
        let remaining_after = slugs.len() - index - 1;
        let reserve = if remaining_after > 0 {
            more_marker(remaining_after).len()
        } else {
            0
        };
        let avail = CLASS_START_MAX.saturating_sub(out.len() + reserve);
        if avail < CLASS_START_STUDENT_MIN {
            out.push_str(&more_marker(slugs.len() - index));
            break;
        }
        let mem = collect_student_memory(engine, slug, Some(&all_open_reminders))?;
        let grade_total = match &mem.grades {
            Some(rows) => Some(grades_total(engine, slug, rows.len())?),
            None => None,
        };
        let today_obs: Vec<&Found> = mem
            .observations
            .iter()
            .filter(|o| engine::text(&o.fields, "lesson_date").as_deref() == Some(date))
            .collect();
        let (_, due_kinds) = due_from_observations(&today_obs);
        let written_pending = mem
            .grades
            .as_ref()
            .map_or(0, |rows| written_grading_rows(rows).len());
        let slot_text = text::flat(&field_or_none(&mem.student.fields, "class_slot"));
        let as_of =
            engine::text(&mem.student.fields, "memory_as_of").unwrap_or_else(|| "-".to_owned());
        let heading = format!("### {slug} ({slot_text}, as_of={as_of})");

        let due_text = if due_kinds.is_empty() && written_pending == 0 {
            "none".to_owned()
        } else {
            let mut parts = Vec::new();
            if !due_kinds.is_empty() {
                parts.push(due_kinds.join(", "));
            }
            if written_pending > 0 {
                parts.push(format!("written_grading={written_pending}"));
            }
            parts.join("; ")
        };
        let hw = last_homework(&mem.observations, &mem.notes, date);
        let open_text = class_start_open_points(slug, &mem, written_pending);
        let unknown_text = class_start_unknown(&mem, grade_total, &due_kinds, hw.is_some());
        let entries = [
            Entry::new("due: ", due_text),
            Entry::new("hw: ", hw.unwrap_or_else(|| "unknown".to_owned())),
            Entry::new("open: ", open_text),
            Entry::new("unknown: ", unknown_text),
        ];

        let per_student = (avail / (remaining_after + 1))
            .max(CLASS_START_STUDENT_MIN)
            .min(avail);
        let body_room = per_student.saturating_sub(heading.len() + 2);
        let line_bound = (body_room / 4).clamp(40, 180);
        let student_hint = format!("brief {slug}");
        let section = Section {
            heading: &heading,
            budget: per_student,
            bound: Some(line_bound),
            separated: true,
            more_hint: Some(&student_hint),
        };
        let block = text::render(&section, &entries);
        if out.len() + block.len() + reserve > CLASS_START_MAX {
            out.push_str(&more_marker(slugs.len() - index));
            break;
        }
        out.push_str(&block);
    }
    debug_assert!(out.len() <= CLASS_START_MAX);
    Ok(out)
}

fn show(engine: &Engine, domain: &Domain, args: &[String]) -> Result<String, Refusal> {
    let args = Args::parse(args, &[], &["type", "key"])?;
    let (object_type, key) = (args.positional[0].as_str(), args.positional[1].as_str());
    let Some(properties) = domain.types.get(object_type) else {
        let types: Vec<&str> = domain.types.keys().map(String::as_str).collect();
        return Err(Refusal::invalid(
            "type",
            &format!("one of {}", types.join(", ")),
        ));
    };
    if object_type == "student" {
        check_slug(key, "slug")?;
    } else if key.is_empty() {
        return Err(Refusal::invalid("key", "a key is not empty"));
    }
    let key = engine.key_in_words(object_type, key)?;
    let key = key.as_str();
    let got = if object_type == "student" {
        student_of(engine, key)?
    } else {
        engine.get(object_type, key)?.ok_or_else(|| {
            Refusal::new(
                "unavailable",
                "key",
                &format!("no {object_type} {key} in the store"),
            )
        })?
    };
    let mut out = format!("{object_type} {key}\nhead: {}\n", got.head);
    for name in properties {
        if let Some(v) = engine::text(&got.fields, name) {
            let v = if object_type == "inquiry" && matches!(name.as_str(), "summary" | "outcome") {
                pii::redact_phones(&v)
            } else {
                v
            };
            out.push_str(&format!("{name}: {v}\n"));
        }
    }
    Ok(out)
}

fn roster(engine: &Engine, args: &[String]) -> Result<String, Refusal> {
    Args::parse(args, &[], &[])?;
    let mut students = engine.search(
        "student",
        json!({"in": ["status", ["active", "onboarding"]]}),
    )?;
    students.sort_by(|a, b| a.key.cmp(&b.key));
    if students.is_empty() {
        return Ok("none\n".to_owned());
    }
    Ok(students
        .iter()
        .map(|s| {
            format!(
                "{}\tclass_slot={}\tmemory_as_of={}\n",
                text::flat(&s.key),
                text::flat(&field_or_none(&s.fields, "class_slot")),
                engine::text(&s.fields, "memory_as_of").unwrap_or_else(|| "-".to_owned())
            )
        })
        .collect())
}

/// Every observation of the student and date, by a search with both equalities.
fn observations_of(engine: &Engine, slug: &str, date: &str) -> Result<Vec<Found>, Refusal> {
    engine.search(
        "observation",
        json!({"all": [{"eq": ["student", engine.id("student", slug)]}, {"eq": ["lesson_date", date]}]}),
    )
}

/// Open class or student `parent_notice` reminders due on or before `date`
/// (a standing notice with neither `due` nor `lesson_date` is always due;
/// a notice with `due` or `lesson_date` is due when either is `<= date`).
fn due_notice_rows(all: &[Found], slug: &str, date: &str) -> Vec<Value> {
    reminders_for(all, slug, true)
        .into_iter()
        .filter(|r| engine::text(&r.fields, "kind").as_deref() == Some("parent_notice"))
        .filter(|r| {
            let due = engine::text(&r.fields, "due");
            let lesson_date = engine::text(&r.fields, "lesson_date");
            match (due.as_deref(), lesson_date.as_deref()) {
                (None, None) => true,
                (Some(d), _) if d <= date => true,
                (_, Some(ld)) if ld <= date => true,
                _ => false,
            }
        })
        .map(|r| {
            let scope = if engine::text(&r.fields, "student").is_some() {
                "student"
            } else {
                "class"
            };
            json!({
                "id": r.key,
                "scope": scope,
                "kind": "parent_notice",
                "due": value(&r.fields, "due"),
                "lesson_date": value(&r.fields, "lesson_date"),
                "text": field(&r.fields, "text"),
            })
        })
        .collect()
}

fn due(engine: &Engine, args: &[String]) -> Result<Value, Refusal> {
    let args = Args::parse(args, &[], &["slug", "lesson_date"])?;
    let (slug, date) = (args.positional[0].as_str(), args.positional[1].as_str());
    check_slug(slug, "slug")?;
    check_date(date, "lesson_date")?;
    let slug = engine.pupil(slug)?;
    let slug = slug.as_str();
    let student = student_of(engine, slug)?;
    let observations = observations_of(engine, slug, date)?;
    let obs_refs: Vec<&Found> = observations.iter().collect();
    let (have, due) = due_from_observations(&obs_refs);
    let bindings: Vec<Value> = active_bindings(engine, slug)?
        .iter()
        .map(|b| {
            json!({
                "book_no": field(&b.fields, "book_no"),
                "course_key": value(&b.fields, "course_key"),
                "book_label": value(&b.fields, "book_label"),
            })
        })
        .collect();
    let due_notices = due_notice_rows(&open_reminders_all(engine)?, slug, date);
    let grades = grade_rows(engine, slug)?;
    let mut answer = json!({
        "student": slug,
        "lesson_date": date,
        "memory_as_of": value(&student.fields, "memory_as_of"),
        "have": have.iter().map(|(at, kind)| json!({"kind": kind, "observed_at": at})).collect::<Vec<_>>(),
        "due": due,
        "bindings": bindings,
        "due_notices": due_notices,
    });
    // A store before version 5 has no grades: the member is left out.
    if let Some(rows) = grades {
        let total = grades_total(engine, slug, rows.len())?;
        if total > rows.len() {
            eprintln!(
                "(+{} more; ont search assessment_grade)",
                total - rows.len()
            );
        }
        answer["written_grading"] = written_grading_rows(&rows).into();
    }
    Ok(answer)
}

/// `grades <slug>` (R10): every row of `sql_student_grades`, one JSON object a
/// line. The function is called first (a store before version 5 refuses it
/// `unknown_function`), then the student is read, since the function answers
/// no row for a missing student.
fn grades(engine: &Engine, args: &[String]) -> Result<String, Refusal> {
    let args = Args::parse(args, &[], &["slug"])?;
    let slug = args.positional[0].as_str();
    check_slug(slug, "slug")?;
    let slug = engine.pupil(slug)?;
    let slug = slug.as_str();
    let rows = engine.student_grades(slug)?;
    student_of(engine, slug)?;
    let total = grades_total(engine, slug, rows.len())?;
    if total > rows.len() {
        eprintln!(
            "(+{} more; ont search assessment_grade)",
            total - rows.len()
        );
    }
    Ok(rows
        .into_iter()
        .map(normalize_grade_row)
        .map(|row| format!("{row}\n"))
        .collect())
}

// ---------------------------------------------------------------- writes

/// One action of the schema on one object.
struct Write {
    action: &'static str,
    key: String,
    parameters: Map<String, Value>,
    /// The values the call would set, compared with the stored object.
    sets: Vec<(&'static str, Value)>,
    /// Parameters taken from the clock: out of the comparison and the hash.
    clock: &'static [&'static str],
}

impl Write {
    fn new(action: &'static str, key: String) -> Self {
        Self {
            action,
            key,
            parameters: Map::new(),
            sets: Vec::new(),
            clock: &[],
        }
    }
    /// A parameter that is also a property the call sets.
    fn set(&mut self, name: &'static str, v: Value) {
        self.parameters.insert(name.to_owned(), v.clone());
        self.sets.push((name, v));
    }
    fn set_opt(&mut self, name: &'static str, v: Option<&str>) {
        if let Some(v) = v {
            self.set(name, json!(v));
        }
    }
    /// A parameter that names an object and sets no property.
    fn param(&mut self, name: &str, v: Value) {
        self.parameters.insert(name.to_owned(), v);
    }
    /// A property the action's rule sets to a fixed value.
    fn fixed(&mut self, name: &'static str, v: &str) {
        self.sets.push((name, json!(v)));
    }

    fn request_id(&self, base: &str) -> String {
        self.request_id_with(&self.parameters, base)
    }

    fn request_id_with(&self, parameters: &Map<String, Value>, base: &str) -> String {
        let mut hashed = parameters.clone();
        for name in self.clock {
            hashed.remove(*name);
        }
        let digest = Sha256::digest(
            json!({"action": self.action, "parameters": hashed, "base": base})
                .to_string()
                .as_bytes(),
        );
        let hex: String = digest.iter().map(|b| format!("{b:02x}")).collect();
        format!(
            "{REQUEST_PREFIX}{}",
            &hex[..REQUEST_MAX - REQUEST_PREFIX.len()]
        )
    }

    fn new_pupil_request_id(word: &str) -> String {
        let digest = Sha256::digest(
            json!({"action": "register_student", "slug": word, "base": "new"})
                .to_string()
                .as_bytes(),
        );
        let hex: String = digest.iter().map(|b| format!("{b:02x}")).collect();
        format!(
            "{REQUEST_PREFIX}{}",
            &hex[..REQUEST_MAX - REQUEST_PREFIX.len()]
        )
    }

    fn new_pupil_retry_request_id(word: &str, key: &str) -> String {
        let digest = Sha256::digest(
            json!({"action": "register_student", "slug": word, "key": key, "base": "new"})
                .to_string()
                .as_bytes(),
        );
        let hex: String = digest.iter().map(|b| format!("{b:02x}")).collect();
        format!(
            "{REQUEST_PREFIX}{}",
            &hex[..REQUEST_MAX - REQUEST_PREFIX.len()]
        )
    }

    /// Parameters and expected properties adjusted for `current`: for
    /// `register_student` on an existing pupil, keep the stored `slug` letter
    /// for letter (shared or not) instead of writing a key or typed alias.
    fn for_current(
        &self,
        current: Option<&Got>,
    ) -> (Map<String, Value>, Vec<(&'static str, Value)>) {
        let mut parameters = self.parameters.clone();
        let mut sets = self.sets.clone();
        if self.action == "register_student"
            && let Some(stored) = current
        {
            match value(&stored.fields, "slug").and_then(Value::as_str) {
                Some(slug) => {
                    let val = json!(slug);
                    parameters.insert("slug".to_owned(), val.clone());
                    if let Some((_, existing)) = sets.iter_mut().find(|(name, _)| *name == "slug") {
                        *existing = val;
                    } else {
                        sets.push(("slug", val));
                    }
                }
                None => {
                    parameters.remove("slug");
                    sets.retain(|(name, _)| *name != "slug");
                }
            }
        }
        (parameters, sets)
    }

    fn commit(&self, engine: &Engine, current: Option<&Got>) -> Result<Value, Refusal> {
        let registers = self.action == "register_student";
        if registers {
            // Re-read the store's schema version before every registration.
            engine.ask_version()?;
        }
        let enrolls = registers && current.is_none();
        let made_new = if enrolls {
            engine.enroll(&self.key)?
        } else {
            false
        };
        let forget = |_: &Refusal| {
            if made_new {
                engine.forget(&self.key);
            }
        };
        let retry_key = if made_new {
            Some(engine.key_of(&self.key).inspect_err(forget)?)
        } else {
            None
        };
        let (parameters, sets) = self.for_current(current);
        if registers {
            let number = parameters.get("student_id").and_then(Value::as_str);
            let stored = current
                .and_then(|o| value(&o.fields, "student_id"))
                .and_then(Value::as_str);
            engine
                .may_register(&self.key, number, stored)
                .inspect_err(forget)?;
        }
        if let Some(object) = current
            && sets
                .iter()
                .all(|(name, v)| value(&object.fields, name) == Some(v))
        {
            return Ok(self.answer("already_applied"));
        }
        let request_id = if made_new {
            // On version 7 a new pupil's request id is made of the word alone.
            Self::new_pupil_request_id(&self.key)
        } else {
            let base = current.map_or("new", |o| o.head.as_str());
            self.request_id_with(&parameters, base)
        };
        let outcome = match engine.apply(self.action, &parameters, &request_id) {
            Ok(outcome) => outcome,
            Err(refusal) if made_new && refusal.code == "request_id_reused" => {
                engine.forget(&self.key);
                if engine.registered_fresh(&self.key)?.is_none() {
                    let Some(key) = retry_key else {
                        return Err(refusal);
                    };
                    engine.remember(&self.key, &key);
                    let number = parameters.get("student_id").and_then(Value::as_str);
                    engine
                        .may_register(&self.key, number, None)
                        .inspect_err(forget)?;
                    let retry_id = Self::new_pupil_retry_request_id(&self.key, &key);
                    let outcome = engine
                        .apply(self.action, &parameters, &retry_id)
                        .inspect_err(forget)?;
                    return Ok(self.answer(&outcome));
                }
                let Some(now) = engine.get("student", &self.key)? else {
                    return Err(refusal);
                };
                let (now_params, now_sets) = self.for_current(Some(&now));
                let number = now_params.get("student_id").and_then(Value::as_str);
                let stored = value(&now.fields, "student_id").and_then(Value::as_str);
                engine.may_register(&self.key, number, stored)?;
                if now_sets
                    .iter()
                    .all(|(name, v)| value(&now.fields, name) == Some(v))
                {
                    return Ok(self.answer("already_applied"));
                }
                engine.apply(
                    self.action,
                    &now_params,
                    &self.request_id_with(&now_params, &now.head),
                )?
            }
            Err(refusal) => {
                forget(&refusal);
                return Err(refusal);
            }
        };
        Ok(self.answer(&outcome))
    }

    /// Whether the object already holds every value this write sets, but for
    /// `status`, which it holds as `status` says: the final state of a pair.
    fn holds_with_status(&self, object: &Got, status: &str) -> bool {
        value(&object.fields, "status") == Some(&json!(status))
            && self
                .sets
                .iter()
                .filter(|(name, _)| *name != "status")
                .all(|(name, v)| value(&object.fields, name) == Some(v))
    }

    fn answer(&self, outcome: &str) -> Value {
        json!({"action": self.action, "key": self.key, "outcome": outcome})
    }
}

/// The values of a student the writes below set.
struct Registered<'a> {
    name: &'a str,
    student_id: Option<&'a str>,
    course_id: Option<&'a str>,
    membership_id: Option<&'a str>,
    status: &'a str,
    class_slot: Option<&'a str>,
}

fn student_write(engine: &Engine, slug: &str, r: &Registered) -> Write {
    let mut w = Write::new("register_student", slug.to_owned());
    w.param("student", engine.id("student", slug));
    w.set("slug", json!(slug));
    w.set("name", json!(r.name));
    w.set_opt("student_id", r.student_id);
    w.set_opt("course_id", r.course_id);
    w.set_opt("membership_id", r.membership_id);
    w.set("status", json!(r.status));
    w.set_opt("class_slot", r.class_slot);
    w
}

fn surface_write(engine: &Engine, slug: &str, surface: &str) -> Write {
    let mut w = Write::new("set_surface", slug.to_owned());
    w.param("student", engine.id("student", slug));
    w.set("surface", json!(surface));
    w
}

/// The values of a binding the writes below set.
struct Binding<'a> {
    label: &'a str,
    course_key: Option<&'a str>,
    role: Option<&'a str>,
    status: &'a str,
    provenance: &'a str,
    at: Option<&'a str>,
}

fn bind_write(engine: &Engine, slug: &str, book: &str, b: &Binding) -> Write {
    let key = format!("{slug}|{book}");
    let mut w = Write::new("bind_textbook", key.clone());
    w.param("binding", engine.id("textbook_binding", &key));
    w.set("student", engine.id("student", slug));
    w.set("book_no", json!(book));
    w.set("book_label", json!(b.label));
    w.set_opt("course_key", b.course_key);
    w.set_opt("role", b.role);
    w.set("status", json!(b.status));
    w.set("provenance", json!(b.provenance));
    w.set_opt("observed_at", b.at);
    w
}

fn unbind_write(engine: &Engine, slug: &str, book: &str) -> Write {
    let key = format!("{slug}|{book}");
    let mut w = Write::new("retire_binding", key.clone());
    w.param("student", engine.id("student", slug));
    w.param("binding", engine.id("textbook_binding", &key));
    w.fixed("status", "retired");
    w
}

fn note_write(engine: &Engine, slug: &str, date: &str, text: &str, provenance: &str) -> Write {
    let key = format!("{slug}|{date}");
    let mut w = Write::new("write_lesson_note", key.clone());
    w.param("note", engine.id("lesson_note", &key));
    w.set("student", engine.id("student", slug));
    w.set("lesson_date", json!(date));
    w.set("text", json!(text));
    w.set("provenance", json!(provenance));
    w
}

/// The values of a reminder the writes below set.
struct Reminder<'a> {
    text: &'a str,
    student: Option<&'a str>,
    due: Option<&'a str>,
    provenance: &'a str,
    kind: Option<&'a str>,
    lesson_date: Option<&'a str>,
    inquiry: Option<&'a str>,
}

fn open_write(engine: &Engine, id: &str, r: &Reminder) -> Write {
    let mut w = Write::new("open_reminder", id.to_owned());
    w.param("reminder", engine.id("reminder", id));
    w.set("text", json!(r.text));
    if let Some(slug) = r.student {
        w.set("student", engine.id("student", slug));
    }
    w.set_opt("due", r.due);
    w.set("provenance", json!(r.provenance));
    w.set_opt("kind", r.kind);
    w.set_opt("lesson_date", r.lesson_date);
    if let Some(inquiry) = r.inquiry {
        w.set("inquiry", engine.id("inquiry", inquiry));
    }
    w.fixed("status", "open");
    w
}

fn close_write(engine: &Engine, id: &str) -> Write {
    let mut w = Write::new("close_reminder", id.to_owned());
    w.param("reminder", engine.id("reminder", id));
    w.fixed("status", "closed");
    w
}

fn write_command(
    engine: &Engine,
    domain: &Domain,
    command: &str,
    args: &[String],
) -> Result<Value, Refusal> {
    match command {
        "student" => student(engine, args),
        "surface" => {
            let a = Args::parse(args, &["text"], &["slug"])?;
            let slug = a.positional[0].as_str();
            check_slug(slug, "slug")?;
            let surface = content(a.required("text")?, "--text")?;
            let slug = engine.pupil(slug)?;
            let slug = slug.as_str();
            surface_write(engine, slug, &surface)
                .commit(engine, engine.get("student", slug)?.as_ref())
        }
        "bind" => {
            let a = Args::parse(
                args,
                &["label", "course-key", "role", "status", "at", "provenance"],
                &["slug", "book_no"],
            )?;
            let (slug, book) = (a.positional[0].as_str(), a.positional[1].as_str());
            check_slug(slug, "slug")?;
            check_digits(book, "book_no")?;
            let label = a.required("label")?;
            let provenance = a.required("provenance")?;
            let status = a.opt("status").unwrap_or("active");
            if !matches!(status, "active" | "candidate") {
                return Err(Refusal::invalid("--status", "active or candidate"));
            }
            if let Some(at) = a.opt("at") {
                check_utc(at, "--at")?;
            }
            let slug = engine.pupil(slug)?;
            let slug = slug.as_str();
            let key = format!("{slug}|{book}");
            let w = bind_write(
                engine,
                slug,
                book,
                &Binding {
                    label,
                    course_key: a.opt("course-key"),
                    role: a.opt("role"),
                    status,
                    provenance,
                    at: a.opt("at"),
                },
            );
            w.commit(engine, engine.get("textbook_binding", &key)?.as_ref())
        }
        "unbind" => {
            let a = Args::parse(args, &[], &["slug", "book_no"])?;
            let (slug, book) = (a.positional[0].as_str(), a.positional[1].as_str());
            check_slug(slug, "slug")?;
            check_digits(book, "book_no")?;
            let slug = engine.pupil(slug)?;
            let slug = slug.as_str();
            let key = format!("{slug}|{book}");
            unbind_write(engine, slug, book)
                .commit(engine, engine.get("textbook_binding", &key)?.as_ref())
        }
        "observed" => {
            let a = Args::parse(
                args,
                &["at", "summary", "tool", "record"],
                &["slug", "kind", "lesson_date"],
            )?;
            let (slug, kind, date) = (
                a.positional[0].as_str(),
                a.positional[1].as_str(),
                a.positional[2].as_str(),
            );
            check_slug(slug, "slug")?;
            if !domain.kinds.iter().any(|k| k == kind) {
                return Err(Refusal::invalid(
                    "kind",
                    &format!("one of {}", domain.kinds.join(", ")),
                ));
            }
            check_date(date, "lesson_date")?;
            let at = a.required("at")?;
            check_utc(at, "--at")?;
            check_not_before_lesson(at, date)?;
            let summary = content(a.required("summary")?, "--summary")?;
            let slug = engine.pupil(slug)?;
            let slug = slug.as_str();
            let key = format!("{slug}|{kind}|{date}|{at}");
            let mut w = Write::new("record_observation", key.clone());
            w.param("observation", engine.id("observation", &key));
            w.set("student", engine.id("student", slug));
            w.set("kind", json!(kind));
            w.set("lesson_date", json!(date));
            w.set("observed_at", json!(at));
            w.set("summary", json!(summary));
            w.set_opt("tool", a.opt("tool"));
            w.set_opt("record_id", a.opt("record"));
            w.commit(engine, engine.get("observation", &key)?.as_ref())
        }
        "note" => {
            let a = Args::parse(args, &["provenance", "text"], &["slug", "lesson_date"])?;
            let (slug, date) = (a.positional[0].as_str(), a.positional[1].as_str());
            check_slug(slug, "slug")?;
            check_date(date, "lesson_date")?;
            let provenance = a.required("provenance")?;
            let text = content(a.required("text")?, "--text")?;
            let slug = engine.pupil(slug)?;
            let slug = slug.as_str();
            let key = format!("{slug}|{date}");
            note_write(engine, slug, date, &text, provenance)
                .commit(engine, engine.get("lesson_note", &key)?.as_ref())
        }
        "remind" => remind(engine, args),
        "counsel" => counsel(engine, args),
        _ => Err(Refusal::usage("", USAGE)),
    }
}

// ---------------------------------------------------------------- grades

/// The `--provenance` word the teacher-side members of a grade accept.
const GRADE_WORD: &str = "teacher_confirmed";

/// What `grade` was given, checked before any engine call.
struct GradeGiven<'a> {
    server: Option<(i64, &'a str)>,
    label: Option<&'a str>,
    taken: Option<&'a str>,
    written: bool,
    no_written: bool,
    /// The final score and its basis.
    fin: Option<(i64, &'a str)>,
    /// The teacher's word: the request key and the time it was said.
    word: Option<(&'a str, &'a str)>,
    withdraw: bool,
}

/// `grade`'s own argument walk: `--written`, `--no-written` and `--withdraw`
/// take no value; every other option takes one, as `Args` has it.
fn grade_args(args: &[String]) -> Result<(Args, bool, bool, bool), Refusal> {
    let mut rest = Vec::new();
    let (mut written, mut no_written, mut withdraw) = (false, false, false);
    let mut iter = args.iter();
    while let Some(arg) = iter.next() {
        match arg.as_str() {
            "--written" | "--no-written" | "--withdraw" => {
                let seen = match arg.as_str() {
                    "--written" => &mut written,
                    "--no-written" => &mut no_written,
                    _ => &mut withdraw,
                };
                if std::mem::replace(seen, true) {
                    return Err(Refusal::usage(arg, &format!("{arg} is given twice")));
                }
            }
            other => {
                rest.push(arg.clone());
                if other.starts_with("--")
                    && let Some(value) = iter.next()
                {
                    rest.push(value.clone());
                }
            }
        }
    }
    let parsed = Args::parse(
        &rest,
        &[
            "server-score",
            "observed-at",
            "label",
            "taken",
            "final-score",
            "basis",
            "provenance",
            "request",
            "said-at",
        ],
        &["slug", "ass_no", "testing_no"],
    )?;
    Ok((parsed, written, no_written, withdraw))
}

fn grade_score(a: &Args, name: &str) -> Result<Option<i64>, Refusal> {
    a.opt(name)
        .map(|n| {
            n.parse::<i64>().map_err(|_| {
                Refusal::usage(&format!("--{name}"), &format!("--{name} takes an integer"))
            })
        })
        .transpose()
}

/// Both of a pair of options, or neither.
fn grade_pair<'a>(
    a: &'a Args,
    first: &str,
    second: &str,
) -> Result<Option<(&'a str, &'a str)>, Refusal> {
    match (a.opt(first), a.opt(second)) {
        (Some(x), Some(y)) => Ok(Some((x, y))),
        (None, None) => Ok(None),
        (Some(_), None) => Err(Refusal::usage(
            &format!("--{second}"),
            &format!("--{first} needs --{second}"),
        )),
        (None, Some(_)) => Err(Refusal::usage(
            &format!("--{first}"),
            &format!("--{second} needs --{first}"),
        )),
    }
}

/// The values `grade` was given, every form check done and no engine called.
fn grade_given<'a>(
    a: &'a Args,
    written: bool,
    no_written: bool,
    withdraw: bool,
) -> Result<GradeGiven<'a>, Refusal> {
    let server = match (grade_score(a, "server-score")?, a.opt("observed-at")) {
        (Some(score), Some(at)) => Some((score, at)),
        (None, None) => None,
        (Some(_), None) => {
            return Err(Refusal::usage(
                "--observed-at",
                "--server-score needs --observed-at",
            ));
        }
        (None, Some(_)) => {
            return Err(Refusal::usage(
                "--server-score",
                "--observed-at needs --server-score",
            ));
        }
    };
    let fin = match (grade_score(a, "final-score")?, a.opt("basis")) {
        (Some(score), Some(basis)) => Some((score, basis)),
        (None, None) => None,
        (Some(_), None) => {
            return Err(Refusal::usage("--basis", "--final-score needs --basis"));
        }
        (None, Some(_)) => {
            return Err(Refusal::usage(
                "--final-score",
                "--basis needs --final-score",
            ));
        }
    };
    let word = if withdraw {
        None
    } else {
        grade_pair(a, "request", "said-at")?
    };
    if let Some((_, at)) = server {
        check_utc(at, "--observed-at")?;
    }
    if let Some((_, at)) = word {
        check_utc(at, "--said-at")?;
    }
    if let Some(taken) = a.opt("taken") {
        check_date(taken, "--taken")?;
    }
    let given = GradeGiven {
        server,
        label: a.opt("label"),
        taken: a.opt("taken"),
        written,
        no_written,
        fin,
        word,
        withdraw,
    };
    let teacher_side = written || fin.is_some() || withdraw;
    if given.withdraw {
        let others = server.is_some()
            || written
            || no_written
            || fin.is_some()
            || given.label.is_some()
            || given.taken.is_some()
            || a.opt("said-at").is_some();
        if others {
            return Err(Refusal::usage(
                "--withdraw",
                "--withdraw stands alone with --provenance and --request",
            ));
        }
    } else if no_written && (written || fin.is_some()) {
        return Err(Refusal::usage(
            "--no-written",
            "--no-written cannot be combined with --written or --final-score",
        ));
    } else if server.is_none() && !written && !no_written && fin.is_none() {
        return Err(Refusal::usage(
            "",
            "grade needs one of --server-score, --written, --no-written, --final-score and --withdraw",
        ));
    }
    if teacher_side {
        let provenance = a.required("provenance")?;
        if provenance != GRADE_WORD {
            return Err(Refusal::usage(
                "--provenance",
                &format!("a teacher's word is --provenance {GRADE_WORD}"),
            ));
        }
        a.required("request")?;
        if !withdraw {
            a.required("said-at")?;
        }
    } else if a.opt("provenance").is_some() || word.is_some() {
        return Err(Refusal::usage(
            "--provenance",
            "--provenance, --request and --said-at go with --written, --final-score or --withdraw",
        ));
    }
    Ok(given)
}

/// The request id of a grade's batch: the slug, the keys, every value given
/// and the head revision of what the read answered (a retraction's included;
/// `new` when the grade never existed), so a grade written again after a
/// withdrawal does not replay its first batch.
fn grade_request_id(
    slug: &str,
    key: &str,
    given: &GradeGiven,
    request: Option<&str>,
    base: &str,
) -> String {
    let digest = Sha256::digest(
        json!({
            "slug": slug,
            "key": key,
            "server": given.server,
            "label": given.label,
            "taken": given.taken,
            "written": given.written,
            "no_written": given.no_written,
            "final": given.fin,
            "word": given.word,
            "withdraw": given.withdraw,
            "request": request,
            "base": base,
        })
        .to_string()
        .as_bytes(),
    );
    let hex: String = digest.iter().map(|b| format!("{b:02x}")).collect();
    format!(
        "{REQUEST_PREFIX}{}",
        &hex[..REQUEST_MAX - REQUEST_PREFIX.len()]
    )
}

fn grade_answer(key: &str, outcome: &str, applied: &[&str]) -> Value {
    json!({"action": "grade", "key": key, "outcome": outcome, "applied": applied})
}

/// `grade <slug> <ass_no> <testing_no> ...` (R8, write half of R11): the
/// grade's writes as one `action batch`, or `withdraw_grade` alone.
fn grade(engine: &Engine, args: &[String], test_store: bool) -> Result<Value, Refusal> {
    let (a, written, no_written, withdraw) = grade_args(args)?;
    let (slug, ass_no, testing_no) = (
        a.positional[0].as_str(),
        a.positional[1].as_str(),
        a.positional[2].as_str(),
    );
    check_slug(slug, "slug")?;
    check_digits(ass_no, "ass_no")?;
    check_digits(testing_no, "testing_no")?;
    let given = grade_given(&a, written, no_written, withdraw)?;
    if given.written || given.fin.is_some() || given.withdraw {
        provenance::verify_teacher_request(a.required("request")?, test_store)?;
    }
    let slug = engine.pupil(slug)?;
    let slug = slug.as_str();
    let key = format!("{slug}|{ass_no}|{testing_no}");

    // The function first: a store before version 5 refuses it
    // (`unknown_function`) and nothing is written.
    engine.student_grades(slug)?;
    if let Some(label) = given.label {
        check_no_student_name(engine, slug, label, "--label")?;
    }
    let read = engine.get("assessment_grade", &key)?;
    let base = read.as_ref().map_or("new", |g| g.head.as_str());
    // A retracted grade counts as missing for what is opened and held.
    let stored = read.as_ref().filter(|g| !g.retracted());

    let request_id = grade_request_id(slug, &key, &given, a.opt("request"), base);
    let grade_id = engine.id("assessment_grade", &key);
    let mut batch: Vec<(&'static str, Map<String, Value>)> = Vec::new();

    if given.withdraw {
        if stored.is_none() {
            return Ok(grade_answer(&key, "already_applied", &[]));
        }
        let mut p = Map::new();
        p.insert("grade".to_owned(), grade_id);
        p.insert("provenance".to_owned(), json!(GRADE_WORD));
        if let Some(request) = a.opt("request") {
            p.insert("request".to_owned(), json!(request));
        }
        batch.push(("withdraw_grade", p));
        return grade_apply(engine, &key, &request_id, &batch);
    }

    let held = |name: &str, v: Value| stored.is_some_and(|g| value(&g.fields, name) == Some(&v));
    let has_final = held_present(stored, "final_score");
    let written_held = held("written_items", json!(true)) || has_final;
    let no_written_held = held("written_items", json!(false));
    let server_held = given.server.is_none_or(|(score, at)| {
        held("server_score", json!(score)) && held("server_observed_at", json!(at))
    });
    let final_held = match (given.fin, given.word) {
        (Some((score, basis)), Some((request, at))) => {
            held("final_score", json!(score))
                && held("basis", json!(basis))
                && held("final_request", json!(request))
                && held("final_at", json!(at))
        }
        _ => true,
    };
    let held_all = stored.is_some()
        && server_held
        && (!given.written || written_held)
        && (!given.no_written || no_written_held)
        && final_held
        && given.label.is_none_or(|l| held("test_label", json!(l)))
        && given.taken.is_none_or(|t| held("taken_date", json!(t)));
    if held_all {
        return Ok(grade_answer(&key, "already_applied", &[]));
    }

    let describe = |p: &mut Map<String, Value>| {
        if let Some(label) = given.label {
            p.insert("test_label".to_owned(), json!(label));
        }
        if let Some(taken) = given.taken {
            p.insert("taken_date".to_owned(), json!(taken));
        }
    };
    let with_grade = || {
        let mut p = Map::new();
        p.insert("grade".to_owned(), grade_id.clone());
        p
    };
    if stored.is_none() {
        let mut p = with_grade();
        p.insert("student".to_owned(), engine.id("student", slug));
        p.insert("ass_no".to_owned(), json!(ass_no));
        p.insert("testing_no".to_owned(), json!(testing_no));
        describe(&mut p);
        batch.push(("open_grade", p));
    }
    if let Some((score, at)) = given.server {
        let mut p = with_grade();
        p.insert("server_score".to_owned(), json!(score));
        p.insert("server_observed_at".to_owned(), json!(at));
        describe(&mut p);
        batch.push(("record_server_score", p));
    }
    if given.no_written && !no_written_held {
        let mut p = with_grade();
        describe(&mut p);
        batch.push(("record_no_written_items", p));
    }
    if let Some((request, at)) = given.word {
        if given.written && !written_held {
            let mut p = with_grade();
            p.insert("provenance".to_owned(), json!(GRADE_WORD));
            p.insert("written_request".to_owned(), json!(request));
            p.insert("written_at".to_owned(), json!(at));
            describe(&mut p);
            batch.push(("mark_written_items", p));
        }
        if let Some((score, basis)) = given.fin {
            let mut p = with_grade();
            p.insert("final_score".to_owned(), json!(score));
            p.insert("basis".to_owned(), json!(basis));
            p.insert("provenance".to_owned(), json!(GRADE_WORD));
            p.insert("final_request".to_owned(), json!(request));
            p.insert("final_at".to_owned(), json!(at));
            describe(&mut p);
            batch.push(("record_final_score", p));
        }
    }
    if batch.is_empty() {
        return Err(Refusal::usage(
            "--label",
            "--label and --taken need --server-score or --final-score",
        ));
    }
    grade_apply(engine, &key, &request_id, &batch)
}

/// Whether the stored grade has a value in `name`.
fn held_present(stored: Option<&Got>, name: &str) -> bool {
    stored.is_some_and(|g| value(&g.fields, name).is_some_and(|v| !v.is_null()))
}

/// The batch as one `action batch`, its items named by action.
fn grade_apply(
    engine: &Engine,
    key: &str,
    request_id: &str,
    batch: &[(&'static str, Map<String, Value>)],
) -> Result<Value, Refusal> {
    let items: Vec<(&str, &Map<String, Value>, &str)> = batch
        .iter()
        .map(|(action, parameters)| (*action, parameters, *action))
        .collect();
    let outcome = engine.batch(request_id, &items)?;
    if outcome == "already_applied" {
        return Ok(grade_answer(key, &outcome, &[]));
    }
    let names: Vec<&str> = batch.iter().map(|(action, _)| *action).collect();
    Ok(grade_answer(key, &outcome, &names))
}

fn student(engine: &Engine, args: &[String]) -> Result<Value, Refusal> {
    let a = Args::parse(
        args,
        &[
            "name",
            "student-id",
            "course-id",
            "membership-id",
            "status",
            "class-slot",
        ],
        &["slug"],
    )?;
    let slug = a.positional[0].as_str();
    check_slug(slug, "slug")?;
    let name = a.required("name")?;
    // Read the store's schema version before registering, so a version 7 store
    // without `sql_student_by_alias` is refused before any lookup or write.
    engine.ask_version()?;
    let known = engine.registered(slug)?;
    let current = match &known {
        Some(slug) => engine.get("student", slug)?,
        None => None,
    };
    // A new word is kept as it was given.
    let slug = known.as_deref().unwrap_or(slug);
    let status = match (a.opt("status"), &current) {
        (Some(status), _) => status.to_owned(),
        (None, Some(stored)) => field(&stored.fields, "status"),
        (None, None) => {
            return Err(Refusal::usage(
                "--status",
                "--status is required when the student is new",
            ));
        }
    };
    let w = student_write(
        engine,
        slug,
        &Registered {
            name,
            student_id: a.opt("student-id"),
            course_id: a.opt("course-id"),
            membership_id: a.opt("membership-id"),
            status: &status,
            class_slot: a.opt("class-slot"),
        },
    );
    w.commit(engine, current.as_ref())
}

fn check_id(id: &str) -> Result<(), Refusal> {
    // A reminder's id is written in a slug's characters, so a brief line can
    // always hold it.
    check_slug(id, "id")
}

fn remind(engine: &Engine, args: &[String]) -> Result<Value, Refusal> {
    match args.first().map(String::as_str) {
        Some("open") => {
            let a = Args::parse(
                &args[1..],
                &[
                    "text",
                    "student",
                    "due",
                    "provenance",
                    "kind",
                    "lesson-date",
                    "inquiry",
                ],
                &["id"],
            )?;
            let id = a.positional[0].as_str();
            check_id(id)?;
            let text = a.required("text")?;
            let provenance = a.required("provenance")?;
            if let Some(slug) = a.opt("student") {
                check_slug(slug, "--student")?;
            }
            if let Some(due) = a.opt("due") {
                check_date(due, "--due")?;
            }
            if let Some(lesson_date) = a.opt("lesson-date") {
                check_date(lesson_date, "--lesson-date")?;
            }
            if let Some(inquiry) = a.opt("inquiry")
                && inquiry.is_empty()
            {
                return Err(Refusal::invalid("--inquiry", "a key is not empty"));
            }
            let student = a.opt("student").map(|s| engine.pupil(s)).transpose()?;
            let inquiry = a
                .opt("inquiry")
                .map(|key| engine.key_in_words("inquiry", key))
                .transpose()?;
            let w = open_write(
                engine,
                id,
                &Reminder {
                    text,
                    student: student.as_deref(),
                    due: a.opt("due"),
                    provenance,
                    kind: a.opt("kind"),
                    lesson_date: a.opt("lesson-date"),
                    inquiry: inquiry.as_deref(),
                },
            );
            w.commit(engine, engine.get("reminder", id)?.as_ref())
        }
        Some("close") => {
            let a = Args::parse(&args[1..], &[], &["id"])?;
            let id = a.positional[0].as_str();
            check_id(id)?;
            close_write(engine, id).commit(engine, engine.get("reminder", id)?.as_ref())
        }
        _ => Err(Refusal::usage(
            "",
            "remind open <id> ... | remind close <id>",
        )),
    }
}

fn counsel(engine: &Engine, args: &[String]) -> Result<Value, Refusal> {
    let step = args.first().map(String::as_str).unwrap_or("");
    let allowed: &[&str] = match step {
        "prepare" => &["purpose", "form", "stored-at"],
        "result" => &["result"],
        "close" => &[],
        _ => {
            return Err(Refusal::usage(
                "",
                "counsel prepare|result|close <slug> <date> ...",
            ));
        }
    };
    let a = Args::parse(&args[1..], allowed, &["slug", "date"])?;
    let (slug, date) = (a.positional[0].as_str(), a.positional[1].as_str());
    check_slug(slug, "slug")?;
    check_date(date, "date")?;
    // Every form check comes before the first call to the engine.
    let (purpose, file) = match step {
        "prepare" => (
            a.required("purpose")?,
            file_content(a.required("form")?, "--form")?,
        ),
        "result" => ("", file_content(a.required("result")?, "--result")?),
        _ => ("", String::new()),
    };
    let slug = engine.pupil(slug)?;
    let slug = slug.as_str();
    let key = format!("{slug}|{date}");
    let counseling = engine.id("counseling", &key);
    let w = match step {
        "prepare" => {
            let mut w = Write::new("prepare_counseling", key.clone());
            w.param("counseling", counseling);
            w.set("student", engine.id("student", slug));
            w.set("date", json!(date));
            w.set("purpose", json!(purpose));
            w.set("form", json!(file));
            w.set_opt("stored_at", a.opt("stored-at"));
            w.fixed("status", "prepared");
            w
        }
        "result" => {
            let mut w = Write::new("record_counseling", key.clone());
            w.param("counseling", counseling);
            w.set("result", json!(file));
            w.fixed("status", "held");
            w
        }
        _ => {
            let mut w = Write::new("close_counseling", key.clone());
            w.param("counseling", counseling);
            w.fixed("status", "closed");
            w
        }
    };
    w.commit(engine, engine.get("counseling", &key)?.as_ref())
}

// ---------------------------------------------------------------- day-close

fn day_close(engine: &Engine, args: &[String]) -> Result<i32, Refusal> {
    let Some((date, slugs)) = args.split_first() else {
        return Err(Refusal::usage("", "day-close <lesson_date> <slug>..."));
    };
    if slugs.is_empty() || args.iter().any(|a| a.starts_with("--")) {
        return Err(Refusal::usage("", "day-close <lesson_date> <slug>..."));
    }
    check_date(date, "lesson_date")?;
    let now = utc_now();
    let mut refused = false;
    for slug in slugs {
        match close_one(engine, date, slug, &now) {
            Ok(answer) => println!("{answer}"),
            Err(refusal) if refusal.exit == 3 => return Err(refusal),
            Err(refusal) => {
                refused = true;
                println!("{}", refusal.line());
            }
        }
    }
    Ok(i32::from(refused))
}

fn close_one(engine: &Engine, date: &str, slug: &str, now: &str) -> Result<Value, Refusal> {
    check_slug(slug, "slug")?;
    let slug = engine.pupil(slug)?;
    let slug = slug.as_str();
    let student = student_of(engine, slug)?;
    let observations = observations_of(engine, slug, date)?;
    let note = engine.get("lesson_note", &format!("{slug}|{date}"))?;
    if observations.is_empty() && note.is_none() {
        return Err(Refusal::new(
            "nothing_read",
            "slug",
            &format!("{slug}: no observation and no note of {date}"),
        ));
    }
    let mut w = Write::new("close_lesson_day", slug.to_owned());
    w.param("student", engine.id("student", slug));
    w.param("lesson_date", json!(date));
    w.param("updated_at", json!(now));
    w.fixed("memory_as_of", date);
    w.clock = &["updated_at"];
    w.commit(engine, Some(&student))
}

// ---------------------------------------------------------------- inquiry & scan

/// Counter `n` of an inquiry key `<slug>|<received_on>|<n>`, parsed as a number.
fn inquiry_counter(key: &str) -> u64 {
    key.rsplit('|')
        .next()
        .and_then(|s| s.parse::<u64>().ok())
        .unwrap_or(0)
}

/// Order inquiries by `received_on` descending, then by counter `n` descending
/// as a number, then by key descending for determinism.
fn sort_inquiries(found: &mut [Found]) {
    found.sort_by(|a, b| {
        let a_date = field(&a.fields, "received_on");
        let b_date = field(&b.fields, "received_on");
        (b_date, inquiry_counter(&b.key), &b.key).cmp(&(a_date, inquiry_counter(&a.key), &a.key))
    });
}

fn check_no_phone(text: &str, field: &str) -> Result<(), Refusal> {
    if pii::has_phone(text) {
        Err(Refusal::pii(field))
    } else {
        Ok(())
    }
}

fn check_no_student_name(
    engine: &Engine,
    slug: &str,
    text: &str,
    field: &str,
) -> Result<(), Refusal> {
    if !is_valid_slug(slug) {
        return Ok(());
    }
    if let Some(student) = engine.get("student", slug)?
        && let Some(name) = engine::text(&student.fields, "name")
        && pii::contains_stored_name(text, &name)
    {
        return Err(Refusal::pii(field));
    }
    Ok(())
}

fn check_inquiry_key(key: &str) -> Result<(), Refusal> {
    if key.is_empty() {
        Err(Refusal::invalid("key", "a key is not empty"))
    } else {
        Ok(())
    }
}

fn inquiry_list(engine: &Engine, args: &[String]) -> Result<String, Refusal> {
    let a = Args::parse(args, &["student", "state"], &[])?;
    let mut clauses = Vec::new();
    if let Some(slug) = a.opt("student") {
        check_slug(slug, "--student")?;
        let slug = &engine.pupil(slug)?;
        clauses.push(json!({"eq": ["student", engine.id("student", slug)]}));
    }
    if let Some(state) = a.opt("state") {
        clauses.push(json!({"eq": ["state", state]}));
    }
    let filter = match clauses.len() {
        0 => Value::Null,
        1 => clauses.pop().unwrap_or(Value::Null),
        _ => json!({"all": clauses}),
    };
    let mut found = engine.search("inquiry", filter)?;
    sort_inquiries(&mut found);
    let entries: Vec<Entry> = found
        .iter()
        .map(|q| {
            Entry::new(
                format!(
                    "{} {} {} {}: ",
                    q.key,
                    field(&q.fields, "state"),
                    field(&q.fields, "topic"),
                    field(&q.fields, "asker_role")
                ),
                pii::redact_phones(&field(&q.fields, "summary")),
            )
        })
        .collect();
    Ok(text::render_list(
        &entries,
        INQUIRY_LIST_MAX,
        INQUIRY_LINE_MAX,
        Some("filter with --student/--state or ont search inquiry"),
    ))
}

fn inquiry_write(engine: &Engine, args: &[String]) -> Result<Value, Refusal> {
    match args.first().map(String::as_str) {
        Some("log") => inquiry_log(engine, &args[1..]),
        Some("approval-request") => inquiry_approval_request(engine, &args[1..]),
        Some("approve") => inquiry_approve(engine, &args[1..]),
        Some("decide") => inquiry_decide(engine, &args[1..]),
        Some("done") => inquiry_done(engine, &args[1..]),
        _ => Err(Refusal::usage(
            "",
            "inquiry log|approval-request|approve|decide|done|list ...",
        )),
    }
}

fn inquiry_log(engine: &Engine, args: &[String]) -> Result<Value, Refusal> {
    let a = Args::parse(
        args,
        &[
            "channel",
            "asker",
            "topic",
            "summary",
            "lesson-date",
            "counseling",
        ],
        &["slug", "received_on"],
    )?;
    let (slug, received_on) = (a.positional[0].as_str(), a.positional[1].as_str());
    check_slug(slug, "slug")?;
    check_date(received_on, "received_on")?;
    let channel = a.required("channel")?;
    let asker = a.required("asker")?;
    let topic = a.required("topic")?;
    let summary = a.required("summary")?;
    if let Some(lesson_date) = a.opt("lesson-date") {
        check_date(lesson_date, "--lesson-date")?;
    }
    if let Some(counseling_date) = a.opt("counseling") {
        check_date(counseling_date, "--counseling")?;
    }
    check_no_phone(summary, "--summary")?;
    let slug = engine.pupil(slug)?;
    let slug = slug.as_str();
    check_no_student_name(engine, slug, summary, "--summary")?;

    let mut existing = engine.search(
        "inquiry",
        json!({"all": [
            {"eq": ["student", engine.id("student", slug)]},
            {"eq": ["received_on", received_on]}
        ]}),
    )?;
    existing.sort_by_key(|q| inquiry_counter(&q.key));
    if let Some(matched) = existing.iter().find(|q| {
        engine::text(&q.fields, "topic").as_deref() == Some(topic)
            && engine::text(&q.fields, "summary").as_deref() == Some(summary)
    }) {
        return Ok(json!({
            "action": "log_inquiry",
            "key": matched.key,
            "outcome": "already_applied",
        }));
    }
    let taken: BTreeSet<String> = existing.into_iter().map(|q| q.key).collect();
    let mut n: u64 = 1;
    for attempt in 0..=INQUIRY_LOG_CONFLICT_RETRIES {
        while taken.contains(&format!("{slug}|{received_on}|{n}")) {
            n += 1;
        }
        let key = format!("{slug}|{received_on}|{n}");
        let mut w = Write::new("log_inquiry", key.clone());
        w.param("inquiry", engine.id("inquiry", &key));
        w.set("student", engine.id("student", slug));
        w.set("received_on", json!(received_on));
        w.set("channel", json!(channel));
        w.set("asker_role", json!(asker));
        w.set("topic", json!(topic));
        w.set("summary", json!(summary));
        w.set_opt("lesson_date", a.opt("lesson-date"));
        if let Some(counseling_date) = a.opt("counseling") {
            w.set(
                "counseling",
                engine.id("counseling", &format!("{slug}|{counseling_date}")),
            );
        }
        match engine.apply("log_inquiry", &w.parameters, &w.request_id("new")) {
            Ok(outcome) => return Ok(w.answer(&outcome)),
            Err(refusal)
                if refusal.code == "revision_conflict"
                    && attempt < INQUIRY_LOG_CONFLICT_RETRIES =>
            {
                if let Some(found) = engine.get("inquiry", &key)?
                    && !found.retracted()
                    && engine::text(&found.fields, "topic").as_deref() == Some(topic)
                    && engine::text(&found.fields, "summary").as_deref() == Some(summary)
                {
                    return Ok(json!({
                        "action": "log_inquiry",
                        "key": key,
                        "outcome": "already_applied",
                    }));
                }
                n += 1;
            }
            Err(refusal) => return Err(refusal),
        }
    }
    unreachable!()
}

fn inquiry_approval_request(engine: &Engine, args: &[String]) -> Result<Value, Refusal> {
    let a = Args::parse(args, &[], &["key"])?;
    let key = a.positional[0].as_str();
    check_inquiry_key(key)?;
    let key = engine.key_in_words("inquiry", key)?;
    let key = key.as_str();
    let mut w = Write::new("request_approval", key.to_owned());
    w.param("inquiry", engine.id("inquiry", key));
    w.fixed("state", "pending_approval");
    w.sets.push(("approval_needed", json!(true)));
    w.commit(engine, engine.get("inquiry", key)?.as_ref())
}

fn inquiry_approve(engine: &Engine, args: &[String]) -> Result<Value, Refusal> {
    let a = Args::parse(args, &["by", "provenance", "channel", "at"], &["key"])?;
    let key = a.positional[0].as_str();
    check_inquiry_key(key)?;
    let by = a.required("by")?;
    let provenance = a.required("provenance")?;
    let channel = a.required("channel")?;
    let (at, at_defaulted) = match a.opt("at") {
        Some(at) => {
            check_utc(at, "--at")?;
            (at.to_owned(), false)
        }
        None => (utc_now(), true),
    };
    let key = engine.key_in_words("inquiry", key)?;
    let key = key.as_str();
    let mut w = Write::new("record_approval", key.to_owned());
    w.param("inquiry", engine.id("inquiry", key));
    w.fixed("state", "pending_approval");
    w.set("approved_role", json!(by));
    w.set("approved_provenance", json!(provenance));
    w.set("approved_channel", json!(channel));
    if at_defaulted {
        w.param("approved_at", json!(at));
        w.clock = &["approved_at"];
    } else {
        w.set("approved_at", json!(at));
    }
    w.commit(engine, engine.get("inquiry", key)?.as_ref())
}

fn inquiry_decide(engine: &Engine, args: &[String]) -> Result<Value, Refusal> {
    let a = Args::parse(
        args,
        &["by", "provenance", "outcome", "at"],
        &["key", "decision"],
    )?;
    let (key, decision) = (a.positional[0].as_str(), a.positional[1].as_str());
    check_inquiry_key(key)?;
    let by = a.required("by")?;
    let provenance = a.required("provenance")?;
    if let Some(outcome) = a.opt("outcome") {
        check_no_phone(outcome, "--outcome")?;
    }
    let (at, at_defaulted) = match a.opt("at") {
        Some(at) => {
            check_utc(at, "--at")?;
            (at.to_owned(), false)
        }
        None => (utc_now(), true),
    };
    let key = engine.key_in_words("inquiry", key)?;
    let key = key.as_str();
    if let Some(outcome) = a.opt("outcome") {
        let slug = key.split('|').next().unwrap_or("");
        check_no_student_name(engine, slug, outcome, "--outcome")?;
    }
    let mut w = Write::new("decide_inquiry", key.to_owned());
    w.param("inquiry", engine.id("inquiry", key));
    w.param("decision", json!(decision));
    w.fixed("state", decision);
    w.set("decided_role", json!(by));
    w.set("decided_provenance", json!(provenance));
    w.set_opt("outcome", a.opt("outcome"));
    if at_defaulted {
        w.param("decided_at", json!(at));
        w.clock = &["decided_at"];
    } else {
        w.set("decided_at", json!(at));
    }
    w.commit(engine, engine.get("inquiry", key)?.as_ref())
}

fn inquiry_done(engine: &Engine, args: &[String]) -> Result<Value, Refusal> {
    let a = Args::parse(args, &["outcome", "on"], &["key"])?;
    let key = a.positional[0].as_str();
    check_inquiry_key(key)?;
    let outcome = a.required("outcome")?;
    check_no_phone(outcome, "--outcome")?;
    let (on, on_defaulted) = match a.opt("on") {
        Some(on) => {
            check_date(on, "--on")?;
            (on.to_owned(), false)
        }
        None => (seoul_today(), true),
    };
    let key = engine.key_in_words("inquiry", key)?;
    let key = key.as_str();
    let slug = key.split('|').next().unwrap_or("");
    check_no_student_name(engine, slug, outcome, "--outcome")?;
    let mut w = Write::new("complete_inquiry", key.to_owned());
    w.param("inquiry", engine.id("inquiry", key));
    w.fixed("state", "done");
    w.set("outcome", json!(outcome));
    if on_defaulted {
        w.param("resolved_on", json!(on));
        w.clock = &["resolved_on"];
    } else {
        w.set("resolved_on", json!(on));
    }
    w.commit(engine, engine.get("inquiry", key)?.as_ref())
}

fn scan(engine: &Engine, args: &[String]) -> Result<i32, Refusal> {
    Args::parse(args, &[], &[])?;
    let inquiries = engine.search("inquiry", Value::Null)?;
    let reminders = engine.search("reminder", Value::Null)?;
    let mut scanned: usize = 0;
    let mut keys: Vec<String> = Vec::new();
    for q in &inquiries {
        scanned += 1;
        let summary_hit = engine::text(&q.fields, "summary").is_some_and(|s| pii::has_phone(&s));
        let outcome_hit = engine::text(&q.fields, "outcome").is_some_and(|s| pii::has_phone(&s));
        if summary_hit || outcome_hit {
            keys.push(q.key.clone());
        }
    }
    for r in &reminders {
        if engine::text(&r.fields, "kind").is_none() {
            continue;
        }
        scanned += 1;
        if engine::text(&r.fields, "text").is_some_and(|s| pii::has_phone(&s)) {
            keys.push(r.key.clone());
        }
    }
    keys.sort();
    let hits = keys.len();
    println!(
        "{}",
        json!({"scanned": scanned, "hits": hits, "keys": keys})
    );
    Ok(i32::from(hits > 0))
}
