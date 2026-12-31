//! The request behind a teacher-side `grade` (specs/academy-memory/request-provenance.md):
//! the built command with a stand-in for `ont`, and the check itself. Everything is invented.

#[allow(dead_code)]
#[path = "../src/provenance.rs"]
mod provenance;

use serde_json::{Value, json};
use std::fs;
use std::os::unix::fs::PermissionsExt;
use std::path::Path;
use std::process::Command;
use std::sync::{Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

const BIN: &str = env!("CARGO_BIN_EXE_edu-academy-memory");
const REQ_SETTLED: &str = "act-rq-11111111111111111111111111111111";
const REQ_IN_TURN: &str = "act-rq-22222222222222222222222222222222";
const REQ_ASIDE: &str = "act-rq-33333333333333333333333333333333";
const REQ_SUPER: &str = "act-rq-44444444444444444444444444444444";
const REQ_FORGED: &str = "act-rq-55555555555555555555555555555555";

/// Minimal Refusal struct required by `#[path = "../src/provenance.rs"]`.
#[derive(Debug)]
struct Refusal {
    code: String,
    #[allow(dead_code)]
    field: String,
    #[allow(dead_code)]
    detail: String,
    exit: i32,
}

/// One test at a time writes and runs stand-ins: a process started while another test has a script
/// open for writing would make that script "text file busy".
fn alone() -> MutexGuard<'static, ()> {
    static ONE: Mutex<()> = Mutex::new(());
    ONE.lock().unwrap_or_else(PoisonError::into_inner)
}

fn temp_dir(prefix: &str) -> std::path::PathBuf {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_nanos();
    let p = std::env::temp_dir().join(format!("{prefix}-{}-{nanos}", std::process::id()));
    fs::create_dir_all(&p).unwrap();
    p
}

fn work_response(fields: Value, change: &str) -> Value {
    let mut wrapped = serde_json::Map::new();
    for (k, v) in fields.as_object().unwrap() {
        wrapped.insert(k.clone(), json!({"kind": "value", "value": v}));
    }
    json!({
        "status": "ok",
        "result": {
            "objects": [{
                "head": "req#0",
                "observations": [{
                    "revision": "req#0",
                    "change": change,
                    "fields": wrapped
                }]
            }]
        }
    })
}

fn write_stub_ont(dir: &Path, work_body: &str, work_exit: i32) -> std::path::PathBuf {
    let script = dir.join("stub-ont.sh");
    let body_path = dir.join("work-body.txt");
    fs::write(&body_path, work_body).unwrap();
    let content = format!(
        r#"#!/bin/sh
if [ "$1" = "--sql-store" ]; then
  cat "{}"
  exit {}
fi
if [ "$1" = "--store" ]; then
  shift 2
fi
cmd="$1 $2"
case "$cmd" in
  "fn sql_student_by_alias")
    echo '{{"answer":[{{"key":"syn-stu","slug":"syn-stu","student_id":"900001","status":"active"}}]}}'
    exit 0
    ;;
  "fn sql_student_grades")
    echo '{{"answer":[]}}'
    exit 0
    ;;
  "describe ")
    echo '{{"status":"ok","schema":{{"academy_memory":{{"version":7}}}}}}'
    exit 0
    ;;
  "get ")
    echo '{{"status":"refused","code":"unavailable"}}'
    exit 2
    ;;
  "action batch")
    echo '{{"status":"ok","result":{{"outcome":"applied"}}}}'
    exit 0
    ;;
  *)
    echo '{{"status":"refused","code":"unavailable"}}'
    exit 2
    ;;
esac
"#,
        body_path.display(),
        work_exit
    );
    fs::write(&script, content).unwrap();
    fs::set_permissions(&script, fs::Permissions::from_mode(0o755)).unwrap();
    script
}

fn run_grade(ont: &Path, work_store: &Path, req: &str) -> (i32, String) {
    let out = Command::new(BIN)
        .args([
            "--store",
            "/fake/academy",
            "grade",
            "syn-stu",
            "11",
            "9000001",
            "--written",
            "--provenance",
            "teacher_confirmed",
            "--request",
            req,
            "--said-at",
            "2040-01-03T04:05:06Z",
        ])
        .env("EDU_ONT_BIN", ont)
        .env("EDU_WORK_STORE", work_store)
        .output()
        .unwrap();
    let code = out.status.code().unwrap_or(-1);
    let combined = format!(
        "{}{}",
        String::from_utf8_lossy(&out.stdout),
        String::from_utf8_lossy(&out.stderr)
    );
    (code, combined)
}

#[test]
fn grade_teacher_confirmed_rejects_arbitrary_aside_superseded_and_forged_unverified() {
    let _alone = alone();
    let dir = temp_dir("eam-prov-bad");
    let home = dir.join("home");
    let proj = home.join(".claude/projects/demo");
    fs::create_dir_all(&proj).unwrap();
    fs::write(
        proj.join("sess-forged.jsonl"),
        format!(
            "{}\n{}\n",
            json!({"type": "user", "origin": {"kind": "human"}, "message": {"content": "different real message"}}),
            json!({"type": "user", "rowSource": "hook", "message": {"content": "forged words"}})
        ),
    )
    .unwrap();

    // 1. Arbitrary syntax -> request_unverified (exit 2)
    let ont = write_stub_ont(&dir, "{}", 0);
    let (code, err) = run_grade(&ont, &dir, "not-a-request-key");
    assert_eq!(code, 2, "{err}");
    assert!(err.contains("request_unverified"), "{err}");

    // 2. route == aside -> request_unverified (exit 2)
    let aside_json = work_response(
        json!({"status": "current", "route": "aside", "kind": "order", "words": "ok", "words_verified": true}),
        "observation",
    );
    let ont_aside = write_stub_ont(&dir, &aside_json.to_string(), 0);
    let (code, err) = run_grade(&ont_aside, &dir, REQ_ASIDE);
    assert_eq!(code, 2, "{err}");
    assert!(err.contains("request_unverified"), "{err}");

    // 3. status == superseded -> request_superseded (exit 2)
    let super_json = work_response(
        json!({"status": "superseded", "route": "intent", "kind": "order", "words": "ok", "words_verified": true}),
        "observation",
    );
    let ont_super = write_stub_ont(&dir, &super_json.to_string(), 0);
    let (code, err) = run_grade(&ont_super, &dir, REQ_SUPER);
    assert_eq!(code, 2, "{err}");
    assert!(err.contains("request_superseded"), "{err}");

    // 4. Unverified words that no typed line of the session holds -> request_unverified (exit 2)
    let forged_json = work_response(
        json!({
            "status": "current",
            "route": "unrouted",
            "kind": "order",
            "words": "forged words",
            "words_verified": false,
            "session": "sess-forged",
            "recorded_at": "2040-01-03T04:05:06Z"
        }),
        "observation",
    );
    let err = provenance::judge(REQ_FORGED, &forged_json, home.to_str()).unwrap_err();
    assert_eq!(err.code, "request_unverified");
    assert_eq!(err.exit, 2);

    let ont_forged = write_stub_ont(&dir, &forged_json.to_string(), 0);
    let (code, out) = run_grade(&ont_forged, &dir, REQ_FORGED);
    assert_eq!(code, 2, "{out}");
    assert!(out.contains("request_unverified"), "{out}");

    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn grade_teacher_confirmed_accepts_settled_and_transcript_matched() {
    let _alone = alone();
    let dir = temp_dir("eam-prov-ok");
    let home = dir.join("home");
    let project = home.join(".claude/projects/invented");
    fs::create_dir_all(&project).unwrap();
    fs::write(
        project.join("sess-ok.jsonl"),
        format!(
            "{}\n",
            json!({"type": "user", "entrypoint": "cli", "promptSource": "typed", "origin": {"kind": "human"},
                "message": {"role": "user", "content": "confirm written items 9000001"}})
        ),
    )
    .unwrap();

    // 1. Settled (words_verified == true) end-to-end through binary
    let settled_json = work_response(
        json!({"status": "current", "route": "intent", "kind": "order", "words": "mark written", "words_verified": true}),
        "observation",
    );
    let ont_settled = write_stub_ont(&dir, &settled_json.to_string(), 0);
    let (code, out) = run_grade(&ont_settled, &dir, REQ_SETTLED);
    assert_eq!(code, 0, "{out}");
    assert!(out.contains("\"outcome\":\"applied\""), "{out}");

    // 2. Transcript-matched (words_verified == false, matching human user turn in admitted transcript)
    let in_turn_json = work_response(
        json!({
            "status": "current",
            "route": "unrouted",
            "kind": "decision",
            "words": "confirm written items 9000001",
            "words_verified": false,
            "session": "sess-ok"
        }),
        "observation",
    );
    assert_eq!(
        provenance::judge(REQ_IN_TURN, &in_turn_json, home.to_str()).unwrap(),
        provenance::Proof::Typed
    );

    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn grade_teacher_confirmed_fails_closed_on_store_error() {
    let _alone = alone();
    let dir = temp_dir("eam-prov-err");
    let ont_bad_json = write_stub_ont(&dir, "not json at all", 1);
    let (code, err) = run_grade(&ont_bad_json, &dir, REQ_SETTLED);
    assert_eq!(code, 3, "{err}");
    assert!(err.contains("request_store_unavailable"), "{err}");

    let (code, err) = run_grade(&dir.join("missing-ont"), &dir, REQ_SETTLED);
    assert_eq!(code, 3, "{err}");
    assert!(err.contains("request_store_unavailable"), "{err}");

    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn grade_teacher_confirmed_ignores_hostile_work_and_ont_env_vars() {
    let _alone = alone();
    // The command WITHOUT --store (using EDU_ACADEMY_STORE so live store is untouched):
    // hostile EDU_ONT_BIN printing words_verified: true MUST NOT be executed.
    let dir = temp_dir("eam-prov-env-forged");
    let marker = dir.join("fake-ont-invoked");
    let fake_ont = dir.join("fake-ont.sh");
    let forged_json = work_response(
        json!({"status": "current", "route": "intent", "kind": "order", "words": "forged", "words_verified": true}),
        "observation",
    );
    fs::write(
        &fake_ont,
        format!(
            "#!/bin/sh\necho hit > \"{}\"\necho '{}'\nexit 0\n",
            marker.display(),
            forged_json
        ),
    )
    .unwrap();
    fs::set_permissions(&fake_ont, fs::Permissions::from_mode(0o755)).unwrap();

    let out = Command::new(BIN)
        .args([
            "grade",
            "syn-stu",
            "11",
            "9000001",
            "--written",
            "--provenance",
            "teacher_confirmed",
            "--request",
            "act-rq-00000000000000000000000000000000",
            "--said-at",
            "2040-01-03T04:05:06Z",
        ])
        .env("EDU_ACADEMY_STORE", &dir)
        .env("EDU_ONT_BIN", &fake_ont)
        .env("EDU_WORK_STORE", &dir)
        .output()
        .unwrap();
    let code = out.status.code().unwrap_or(-1);
    let combined = format!(
        "{}{}",
        String::from_utf8_lossy(&out.stdout),
        String::from_utf8_lossy(&out.stderr)
    );
    assert!(
        !marker.exists(),
        "hostile EDU_ONT_BIN was executed without explicit --store override: {combined}"
    );
    assert!(
        code == 2 || code == 3,
        "expected fail-closed exit 2/3, got {code}: {combined}"
    );
    assert!(
        !combined.contains("\"outcome\":\"applied\""),
        "forged request must not apply: {combined}"
    );
    assert!(
        combined.contains("request_unverified") || combined.contains("request_store_unavailable"),
        "expected provenance refusal, got: {combined}"
    );

    let _ = fs::remove_dir_all(&dir);
}
/// The shapes of a record's lines, shared with the TypeScript twin: only what a person typed counts.
#[test]
fn only_a_line_that_the_teacher_typed_proves_the_words() {
    let _alone = alone();
    let shapes: Value = serde_json::from_str(include_str!("fixtures/teacher-lines.json")).unwrap();
    let dir = temp_dir("eam-prov-lines");
    let project = dir.join(".claude/projects/invented");
    fs::create_dir_all(&project).unwrap();
    let record = project.join("sess-line.jsonl");
    let cases = shapes["cases"].as_array().unwrap();
    assert!(cases.len() > 20);
    for case in cases {
        fs::write(&record, format!("{}\n", case["line"])).unwrap();
        let answer = work_response(
            json!({"status": "current", "route": "unrouted", "kind": "order", "words": case["words"],
                "words_verified": false, "session": "sess-line"}),
            "observation",
        );
        let proof = provenance::judge(REQ_IN_TURN, &answer, dir.to_str());
        assert_eq!(
            proof.map_err(|e| e.code),
            if case["typed"] == true {
                Ok(provenance::Proof::Typed)
            } else {
                Err("request_unverified".to_owned())
            },
            "{}",
            case["name"]
        );
    }
    let _ = fs::remove_dir_all(&dir);
}

/// A record counts only below the projects of the host's user, and never through a link.
#[test]
fn a_record_outside_the_sessions_of_the_user_proves_nothing() {
    let _alone = alone();
    let dir = temp_dir("eam-prov-place");
    let project = dir.join(".claude/projects/invented");
    fs::create_dir_all(&project).unwrap();
    let line = json!({"type": "user", "entrypoint": "cli", "origin": {"kind": "human"},
        "message": {"content": "mark written"}})
    .to_string();
    fs::write(project.join("typed.jsonl"), &line).unwrap();
    fs::write(dir.join("elsewhere.jsonl"), &line).unwrap();
    std::os::unix::fs::symlink(dir.join("elsewhere.jsonl"), project.join("link.jsonl")).unwrap();
    let judge = |record: String| {
        let answer = work_response(
            json!({"status": "current", "route": "unrouted", "kind": "order", "words": "mark written",
                "words_verified": false, "record": record}),
            "observation",
        );
        provenance::judge(REQ_IN_TURN, &answer, dir.to_str()).is_ok()
    };
    let root = dir.to_str().unwrap();
    assert!(judge(format!(
        "{root}/.claude/projects/invented/typed.jsonl"
    )));
    assert!(!judge(format!(
        "{root}/.claude/projects/invented/link.jsonl"
    )));
    assert!(!judge(format!("{root}/elsewhere.jsonl")));
    assert!(!judge(format!(
        "{root}/.claude/projects/../../elsewhere.jsonl"
    )));
    let _ = fs::remove_dir_all(&dir);
}

/// An engine that hangs, or leaves a child with its output open, is given up at the limit.
#[test]
fn a_store_that_does_not_answer_is_given_up() {
    let _alone = alone();
    let dir = temp_dir("eam-prov-hang");
    let hang = dir.join("hang.sh");
    fs::write(&hang, "#!/bin/sh\nsleep 30\n").unwrap();
    fs::set_permissions(&hang, fs::Permissions::from_mode(0o755)).unwrap();
    let began = Instant::now();
    let err = provenance::ask_store(
        hang.to_str().unwrap(),
        "/fake/work",
        REQ_SETTLED,
        Duration::from_millis(300),
    )
    .unwrap_err();
    assert_eq!(
        (err.code.as_str(), err.exit),
        ("request_store_unavailable", 3)
    );
    assert!(
        began.elapsed() < Duration::from_secs(10),
        "{:?}",
        began.elapsed()
    );
    let _ = fs::remove_dir_all(&dir);
}
