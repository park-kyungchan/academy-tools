//! The check behind every teacher-side write of `grade`: the request that `--request` names is a
//! current request of the `work` store, and its words are the teacher's
//! (specs/academy-memory/request-provenance.md). The TypeScript twin is
//! `modules/academy-workbench/tools/edu-ops/src/request-provenance.ts`; both suites read
//! `tests/fixtures/teacher-lines.json`.

use crate::Refusal;
use serde_json::{Map, Value, json};
use std::fs::{self, OpenOptions};
use std::io::{Read, Write};
use std::os::unix::fs::{MetadataExt, OpenOptionsExt};
use std::process::{Command, Stdio};
use std::sync::mpsc;
use std::time::{Duration, Instant};

const WORK_STORE: &str = "/var/lib/ontology-platform/ont/v2";
const WORK_ROLE: &str = "lead";
const ONT_BIN: &str = "/usr/local/bin/ont";
/// How long the `work` store may take to answer before the write is refused (R5).
const STORE_LIMIT: Duration = Duration::from_secs(10);
const MAX_RECORD_PATH_BYTES: usize = 400;
const O_NOFOLLOW: i32 = 0x20000;

/// A message of another agent session, whatever origin its line claims.
const PEER: [&str; 2] = ["<cross-session-message", "[Cross-session delivery notice]"];
/// What a harness or a channel puts into the queue of messages.
const ENVELOPES: [&str; 8] = [
    "<event>",
    "<event ",
    "<task-notification>",
    "<task-notification ",
    "<agent-message>",
    "<agent-message ",
    "<command-message>",
    "<local-command-",
];

/// What shows that the words of the request are the teacher's.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Proof {
    /// The store has them as verified.
    Settled,
    /// A line that the teacher typed in the session's record holds them.
    Typed,
}

fn unverified(detail: &str) -> Refusal {
    Refusal {
        code: "request_unverified".to_owned(),
        field: "--request".to_owned(),
        detail: detail.to_owned(),
        exit: 2,
    }
}

fn store_unavailable(detail: &str) -> Refusal {
    Refusal {
        code: "request_store_unavailable".to_owned(),
        field: "work_store".to_owned(),
        detail: detail.to_owned(),
        exit: 3,
    }
}

/// `act-rq-` and 32 lower-case hexadecimal digits.
fn is_request_key(key: &str) -> bool {
    key.strip_prefix("act-rq-").is_some_and(|hex| {
        hex.len() == 32
            && hex
                .bytes()
                .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
    })
}

/// A session record of Claude Code below `<home>/.claude/projects/`. The string is compared.
fn is_session_record(path: &str, home: &str) -> bool {
    let dir = format!("{}/.claude/projects/", home.trim_end_matches('/'));
    !home.is_empty()
        && path.len() <= MAX_RECORD_PATH_BYTES
        && !path.chars().any(char::is_control)
        && path.strip_prefix(&dir).is_some_and(|rest| {
            rest.split('/')
                .all(|part| !part.is_empty() && part != "." && part != "..")
        })
}

/// The home of the passwd entry of the effective user; `HOME` is the caller's to set and is not read.
fn passwd_home() -> Option<String> {
    let uid = fs::metadata("/proc/self").ok()?.uid();
    let passwd = fs::read_to_string("/etc/passwd").ok()?;
    passwd.lines().find_map(|line| {
        let parts: Vec<&str> = line.split(':').collect();
        (parts.len() >= 6 && parts[2].parse::<u32>().ok() == Some(uid) && !parts[5].is_empty())
            .then(|| parts[5].to_owned())
    })
}

fn read_regular(path: &str) -> Option<String> {
    let mut file = OpenOptions::new()
        .read(true)
        .custom_flags(O_NOFOLLOW)
        .open(path)
        .ok()?;
    if !file.metadata().ok()?.is_file() {
        return None;
    }
    let mut bytes = Vec::new();
    file.read_to_end(&mut bytes).ok()?;
    Some(String::from_utf8_lossy(&bytes).into_owned())
}

/// The words of a message: a string, or a list with exactly one text and otherwise only images.
fn text_of(said: &Value) -> Option<&str> {
    if let Some(s) = said.as_str() {
        return Some(s);
    }
    let mut text = None;
    for item in said.as_array()? {
        match item["type"].as_str() {
            Some("text") if text.is_none() => text = Some(item["text"].as_str()?),
            Some("image") => {}
            _ => return None,
        }
    }
    text
}

/// The words after a slash command, for a line that its record marks as one; any other line whole.
fn without_command(content: &str) -> &str {
    let Some((_, rest)) = content
        .strip_prefix("<command-message>")
        .and_then(|c| c.split_once("<command-name>"))
        .and_then(|(_, c)| c.split_once("</command-name>"))
    else {
        return content;
    };
    rest.split_once("<command-args>")
        .and_then(|(_, args)| args.rsplit_once("</command-args>"))
        .map_or("", |(args, _)| args)
}

/// A message that a Lead's session types into another pane: `ORCH`, then no letter, digit or `_`.
fn from_lead(text: &str) -> bool {
    text.strip_prefix("ORCH").is_some_and(|rest| {
        !rest
            .bytes()
            .next()
            .is_some_and(|b| b.is_ascii_alphanumeric() || b == b'_')
    })
}

/// The words of a line that a person typed in a terminal session, else nothing (R3). A run that an
/// agent started leaves `origin` out, or can claim one itself; only `entrypoint` `cli` cannot be
/// claimed by it. So the line has to say both, and a line that says nothing is no person's.
fn teacher_said(line: &Value) -> Option<&str> {
    if ["isMeta", "isCompactSummary", "isSidechain"]
        .iter()
        .any(|flag| line[*flag] == true)
        || line["entrypoint"] != "cli"
        || line["promptSource"] == "sdk"
    {
        return None;
    }
    let words = match line["type"].as_str()? {
        "user"
            if line["origin"]["kind"] == "human"
                && !matches!(
                    line["rowSource"].as_str(),
                    Some("harness" | "local" | "hook")
                ) =>
        {
            let content = text_of(&line["message"]["content"])?;
            if PEER.iter().any(|p| content.starts_with(p)) {
                return None;
            }
            without_command(content)
        }
        "attachment"
            if line["attachment"]["type"] == "queued_command"
                && line["attachment"]["origin"]["kind"] == "human" =>
        {
            let content = text_of(&line["attachment"]["prompt"])?;
            if PEER
                .iter()
                .chain(&ENVELOPES)
                .any(|p| content.starts_with(p))
            {
                return None;
            }
            content
        }
        _ => return None,
    }
    .trim();
    (!words.is_empty() && !from_lead(words)).then_some(words)
}

/// Whether the teacher typed exactly these words in the session record at `path`.
fn typed_in(path: &str, home: &str, words: &str) -> bool {
    is_session_record(path, home)
        && read_regular(path).is_some_and(|record| {
            record.lines().any(|line| {
                serde_json::from_str::<Value>(line)
                    .is_ok_and(|v| teacher_said(&v) == Some(words.trim()))
            })
        })
}

/// The records named after `session` in every project of `home`.
fn records_of(home: &str, session: &str) -> Vec<String> {
    let safe = (1..=64).contains(&session.len())
        && session != "."
        && session != ".."
        && session
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b':' | b'-'));
    let projects = format!("{}/.claude/projects", home.trim_end_matches('/'));
    let Ok(entries) = fs::read_dir(&projects) else {
        return Vec::new();
    };
    if !safe {
        return Vec::new();
    }
    entries
        .flatten()
        .filter_map(|e| e.file_name().into_string().ok())
        .map(|project| format!("{projects}/{project}/{session}.jsonl"))
        .collect()
}

/// Checks `--request` against the host's `work` store. `EDU_WORK_STORE` and `EDU_ONT_BIN` count
/// only in a debug build whose caller named another academy store with `--store` (R6).
pub fn verify_teacher_request(key: &str, test_store: bool) -> Result<Proof, Refusal> {
    let given = |name: &str, default: &str| {
        (cfg!(debug_assertions) && test_store)
            .then(|| std::env::var(name).ok())
            .flatten()
            .filter(|v| !v.trim().is_empty())
            .unwrap_or_else(|| default.to_owned())
    };
    let answer = ask_store(
        &given("EDU_ONT_BIN", ONT_BIN),
        &given("EDU_WORK_STORE", WORK_STORE),
        key.trim(),
        STORE_LIMIT,
    )?;
    judge(key.trim(), &answer, passwd_home().as_deref())
}

/// The answer of `ont get` for the request, within `limit` (R5). Nothing is waited for longer:
/// the reader is left behind when the engine, or a child of it, keeps its output open.
pub fn ask_store(ont: &str, store: &str, key: &str, limit: Duration) -> Result<Value, Refusal> {
    if !is_request_key(key) {
        return Err(unverified(
            "a request key is act-rq- and 32 hexadecimal digits",
        ));
    }
    let body = json!({"id": {
        "object_type": "request",
        "namespace": {"instance": "vps://palantirkc", "account": "root"},
        "native_key": key,
    }})
    .to_string();
    let until = Instant::now() + limit;
    let mut child = Command::new(ont)
        .args(["--sql-store", store, "get"])
        .env_clear()
        .env("PATH", "/usr/local/bin:/usr/bin:/bin")
        .env("LANG", "C.UTF-8")
        .env("ONT_ROLE", WORK_ROLE)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| store_unavailable(&format!("cannot run ont: {}", e.kind())))?;
    let (stdin, stdout) = (child.stdin.take(), child.stdout.take());
    let (send, receive) = mpsc::channel();
    std::thread::spawn(move || {
        if let Some(mut pipe) = stdin {
            let _ = pipe.write_all(body.as_bytes());
        }
    });
    std::thread::spawn(move || {
        let mut out = Vec::new();
        let read = stdout.map(|mut pipe| pipe.read_to_end(&mut out));
        let _ = send.send(matches!(read, Some(Ok(_))).then_some(out));
    });
    let out = receive.recv_timeout(limit);
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) if out.is_ok() => break status,
            Ok(None) if out.is_ok() && Instant::now() < until => {
                std::thread::sleep(Duration::from_millis(5));
            }
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(store_unavailable(&format!(
                    "the work store did not answer within {} ms",
                    limit.as_millis()
                )));
            }
        }
    };
    let answer: Value = out
        .ok()
        .flatten()
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .ok_or_else(|| store_unavailable("the work store gave no readable answer"))?;
    match answer["status"].as_str() {
        Some("ok") if status.success() => Ok(answer),
        Some("refused") => match answer["code"].as_str().unwrap_or("") {
            "unavailable" | "not_found" => Err(unverified(&format!(
                "request {key} is not in the work store"
            ))),
            code => Err(store_unavailable(&format!(
                "the work store refused the request's reading: {code}"
            ))),
        },
        _ => Err(store_unavailable("the work store's reading failed")),
    }
}

fn field<'a>(fields: &'a Map<String, Value>, name: &str) -> Option<&'a Value> {
    let field = fields.get(name)?;
    (field["kind"] == "value").then(|| &field["value"])
}

/// Whether the store's answer shows a current request of the teacher (R2, R3).
pub fn judge(key: &str, answer: &Value, home: Option<&str>) -> Result<Proof, Refusal> {
    let object = &answer["result"]["objects"][0];
    let head = object["observations"]
        .as_array()
        .into_iter()
        .flatten()
        .find(|o| o["revision"].is_string() && o["revision"] == object["head"]);
    let Some(fields) = head
        .filter(|h| h["change"] != "retraction")
        .and_then(|h| h["fields"].as_object())
    else {
        return Err(unverified(&format!(
            "request {key} is not in the work store"
        )));
    };
    let text = |name: &str| field(fields, name).and_then(Value::as_str);
    match text("status") {
        Some("current") => {}
        Some("superseded") => {
            return Err(Refusal {
                code: "request_superseded".to_owned(),
                ..unverified(&format!(
                    "request {key} was replaced; name the request that replaced it"
                ))
            });
        }
        _ => return Err(unverified(&format!("request {key} is not current"))),
    }
    if text("route") == Some("aside") {
        return Err(unverified(&format!("request {key} was set aside")));
    }
    if !matches!(text("kind"), Some("order" | "decision" | "answer")) {
        return Err(unverified(&format!(
            "request {key} is no order, decision or answer"
        )));
    }
    match field(fields, "words_verified").and_then(Value::as_bool) {
        Some(true) => return Ok(Proof::Settled),
        Some(false) => {}
        None => {
            return Err(unverified(&format!(
                "request {key} does not say whether its words are verified"
            )));
        }
    }
    let (words, home) = (text("words").unwrap_or(""), home.unwrap_or(""));
    let records = match (text("record"), text("session")) {
        (Some(record), _) => vec![record.to_owned()],
        (None, Some(session)) => records_of(home, session),
        (None, None) => Vec::new(),
    };
    if records.iter().any(|path| typed_in(path, home, words)) {
        return Ok(Proof::Typed);
    }
    Err(unverified(&format!(
        "the words of request {key} are not verified, and no line that the teacher typed in its session holds them; record his message with ap request words_from and name that request"
    )))
}
