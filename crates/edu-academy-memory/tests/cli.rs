//! The command against a stand-in engine of this test's own, so no engine is
//! needed. The stand-in is a script written into the test's temporary
//! directory that runs this test executable in stand-in mode; where that
//! directory does not allow executing, this executable is run directly. It
//! records each call's arguments and standard input and answers the next
//! answer the test queued. Invented students and texts only.
use serde_json::{Map, Value, json};
use std::collections::BTreeMap;
use std::fs;
use std::io::{Read, Write};
use std::os::unix::fs::{DirBuilderExt, PermissionsExt};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicU64, Ordering};

mod class;

const BIN: &str = env!("CARGO_BIN_EXE_edu-academy-memory");
const MODE: &str = "EDU_MEMORY_STAND_IN";
const SCHEMA: &str = include_str!("../../../ontology/academy-memory.schema.json");
static NEXT: AtomicU64 = AtomicU64::new(0);

type Test = fn();

fn main() {
    // The check of a request asks the work store with an environment of its own, without MODE.
    if std::env::args().nth(1).as_deref() == Some("--sql-store") {
        work_request_stub();
    }
    if let Some(dir) = std::env::var_os(MODE) {
        stand_in(Path::new(&dir));
    }
    let tests: &[(&str, Test)] = &[
        (
            "refuses_bad_input_before_any_call",
            refuses_bad_input_before_any_call,
        ),
        (
            "an_engine_that_cannot_run_is_engine_missing",
            an_engine_that_cannot_run_is_engine_missing,
        ),
        (
            "observed_applies_once_then_already_applied",
            observed_applies_once_then_already_applied,
        ),
        ("observed_before_lesson_date", observed_before_lesson_date),
        (
            "request_id_follows_head_and_file_contents",
            request_id_follows_head_and_file_contents,
        ),
        (
            "student_status_is_required_only_when_new",
            student_status_is_required_only_when_new,
        ),
        (
            "bind_passes_active_and_checks_its_time",
            bind_passes_active_and_checks_its_time,
        ),
        (
            "an_engine_refusal_is_passed_on",
            an_engine_refusal_is_passed_on,
        ),
        (
            "brief_stays_within_its_budgets",
            brief_stays_within_its_budgets,
        ),
        (
            "brief_counts_omitted_rows_with_read_on_hints",
            brief_counts_omitted_rows_with_read_on_hints,
        ),
        (
            "grades_reports_omitted_count_when_sql_limit_reached",
            grades_reports_omitted_count_when_sql_limit_reached,
        ),
        (
            "class_start_summarizes_slot_within_3kb",
            class_start_summarizes_slot_within_3kb,
        ),
        (
            "class_start_resolves_slot_handles_v4_and_overflow",
            class_start_resolves_slot_handles_v4_and_overflow,
        ),
        (
            "class_start_hw_keeps_multiline_and_multiple_items_and_markers",
            class_start_hw_keeps_multiline_and_multiple_items_and_markers,
        ),
        (
            "class_start_hw_picks_latest_lesson_date_and_reports_unknown_without_hw",
            class_start_hw_picks_latest_lesson_date_and_reports_unknown_without_hw,
        ),
        (
            "class_start_and_due_report_grade_sql_cap_overflow",
            class_start_and_due_report_grade_sql_cap_overflow,
        ),
        (
            "brief_grades_keep_scores_when_the_label_is_cut",
            brief_grades_keep_scores_when_the_label_is_cut,
        ),
        ("brief_of_nothing_says_none", brief_of_nothing_says_none),
        ("show_prints_one_object", show_prints_one_object),
        (
            "due_names_the_missing_kinds_and_exact_keys",
            due_names_the_missing_kinds_and_exact_keys,
        ),
        (
            "due_emits_open_parent_notices_only",
            due_emits_open_parent_notices_only,
        ),
        (
            "day_close_closes_each_student",
            day_close_closes_each_student,
        ),
        (
            "day_close_hash_leaves_out_the_clock",
            day_close_hash_leaves_out_the_clock,
        ),
        (
            "roster_prints_one_line_per_student",
            roster_prints_one_line_per_student,
        ),
        (
            "reminders_bindings_and_counselings",
            reminders_bindings_and_counselings,
        ),
        (
            "import_dry_run_plans_every_write_and_calls_nothing",
            import_dry_run_plans_every_write_and_calls_nothing,
        ),
        (
            "import_applies_every_form_and_a_second_run_changes_nothing",
            import_applies_every_form_and_a_second_run_changes_nothing,
        ),
        (
            "import_then_roster_and_brief_show_what_was_read",
            import_then_roster_and_brief_show_what_was_read,
        ),
        (
            "import_counts_a_refusal_and_goes_on",
            import_counts_a_refusal_and_goes_on,
        ),
        (
            "import_cuts_a_long_note_and_a_long_surface",
            import_cuts_a_long_note_and_a_long_surface,
        ),
        (
            "import_leaves_the_directory_as_it_was",
            import_leaves_the_directory_as_it_was,
        ),
        (
            "import_without_an_engine_stops_with_engine_missing",
            import_without_an_engine_stops_with_engine_missing,
        ),
        (
            "import_refuses_bad_arguments_and_a_directory_without_a_registry",
            import_refuses_bad_arguments_and_a_directory_without_a_registry,
        ),
        (
            "import_of_a_clean_directory_exits_zero_twice",
            import_of_a_clean_directory_exits_zero_twice,
        ),
        (
            "import_writes_only_the_close_for_a_reminder_closed_later",
            import_writes_only_the_close_for_a_reminder_closed_later,
        ),
        (
            "every_engine_call_claims_the_academy_role",
            every_engine_call_claims_the_academy_role,
        ),
        (
            "version_flag_prints_package_and_exits_zero",
            version_flag_prints_package_and_exits_zero,
        ),
        (
            "store_defaults_to_env_then_host_path",
            store_defaults_to_env_then_host_path,
        ),
        (
            "inquiry_log_picks_counter_is_idempotent_and_retries_conflict",
            inquiry_log_picks_counter_is_idempotent_and_retries_conflict,
        ),
        (
            "inquiry_log_deduplicates_on_revision_conflict_retry",
            inquiry_log_deduplicates_on_revision_conflict_retry,
        ),
        (
            "inquiry_clock_defaults_leave_out_clock_from_hash_and_rerun",
            inquiry_clock_defaults_leave_out_clock_from_hash_and_rerun,
        ),
        (
            "inquiry_list_orders_bounds_and_redacts_phones",
            inquiry_list_orders_bounds_and_redacts_phones,
        ),
        (
            "remind_open_passes_kind_lesson_date_and_inquiry_only_when_given",
            remind_open_passes_kind_lesson_date_and_inquiry_only_when_given,
        ),
        (
            "brief_leaves_out_inquiries_on_v3_unavailable",
            brief_leaves_out_inquiries_on_v3_unavailable,
        ),
        (
            "inquiry_text_guard_refuses_phone_and_stored_name_without_leaking",
            inquiry_text_guard_refuses_phone_and_stored_name_without_leaking,
        ),
        (
            "show_inquiry_redacts_phone_forms_in_summary_and_outcome_only",
            show_inquiry_redacts_phone_forms_in_summary_and_outcome_only,
        ),
        (
            "scan_counts_hits_and_exits_one_without_printing_values",
            scan_counts_hits_and_exits_one_without_printing_values,
        ),
        (
            "session_env_is_sent_only_when_valid",
            session_env_is_sent_only_when_valid,
        ),
        (
            "grade_builds_one_batch_in_order",
            grade_builds_one_batch_in_order,
        ),
        (
            "grade_refuses_a_teacher_write_without_its_word",
            grade_refuses_a_teacher_write_without_its_word,
        ),
        (
            "grade_retry_is_already_applied",
            grade_retry_is_already_applied,
        ),
        (
            "grade_retry_after_a_lost_answer_is_already_applied",
            grade_retry_after_a_lost_answer_is_already_applied,
        ),
        (
            "grade_needs_a_score_or_a_mark",
            grade_needs_a_score_or_a_mark,
        ),
        (
            "grade_correction_repeating_written_keeps_the_new_final",
            grade_correction_repeating_written_keeps_the_new_final,
        ),
        (
            "grade_correction_back_to_an_earlier_value_is_written",
            grade_correction_back_to_an_earlier_value_is_written,
        ),
        (
            "grade_withdraw_applies_alone_and_a_withdrawn_grade_counts_as_missing",
            grade_withdraw_applies_alone_and_a_withdrawn_grade_counts_as_missing,
        ),
        (
            "grade_on_a_version_4_store_stops_before_any_write",
            grade_on_a_version_4_store_stops_before_any_write,
        ),
        (
            "grade_label_passes_the_stored_name_guard",
            grade_label_passes_the_stored_name_guard,
        ),
        (
            "grade_batch_is_all_or_none_and_keeps_the_engines_refusal",
            grade_batch_is_all_or_none_and_keeps_the_engines_refusal,
        ),
        (
            "grade_no_written_applies_without_teacher_word_and_grades_normalizes_v5",
            grade_no_written_applies_without_teacher_word_and_grades_normalizes_v5,
        ),
        ("alias_same_bytes", alias_same_bytes),
        (
            "alias_writes_land_under_the_key",
            alias_writes_land_under_the_key,
        ),
        ("alias_missing", alias_missing),
        ("alias_ambiguous", alias_ambiguous),
        ("alias_other_refusal", alias_other_refusal),
        ("alias_new_pupil_once", alias_new_pupil_once),
        (
            "alias_number_of_another_pupil",
            alias_number_of_another_pupil,
        ),
        (
            "alias_import_of_a_known_number",
            alias_import_of_a_known_number,
        ),
        (
            "alias_import_of_a_new_class_twice",
            alias_import_of_a_new_class_twice,
        ),
        ("copied_observations_left_out", copied_observations_left_out),
        (
            "m3_import_settles_each_row_at_first_write",
            m3_import_settles_each_row_at_first_write,
        ),
        ("m3_store_changed_stops_run", m3_store_changed_stops_run),
        (
            "m3_new_pupil_request_id_and_race",
            m3_new_pupil_request_id_and_race,
        ),
        (
            "m3_unique_word_or_key_and_six_pupils",
            m3_unique_word_or_key_and_six_pupils,
        ),
        ("m3_unchanged_number_allowed", m3_unchanged_number_allowed),
        (
            "m3_v7_unknown_function_refused",
            m3_v7_unknown_function_refused,
        ),
        ("m3_measure_six_pupils", m3_measure_six_pupils),
        ("m5_student_keeps_stored_slug", m5_student_keeps_stored_slug),
        (
            "m5_import_checks_version_before_first_lookup",
            m5_import_checks_version_before_first_lookup,
        ),
        (
            "m5_import_refused_registration_v6_vs_v7",
            m5_import_refused_registration_v6_vs_v7,
        ),
        (
            "m5_new_pupil_request_id_reused_both_ways",
            m5_new_pupil_request_id_reused_both_ways,
        ),
        (
            "m5_describe_without_version_is_refused",
            m5_describe_without_version_is_refused,
        ),
    ];
    let filters: Vec<String> = std::env::args()
        .skip(1)
        .filter(|a| !a.starts_with('-'))
        .collect();
    let mut failed = Vec::new();
    let mut ran = 0;
    for (name, test) in tests {
        if !filters.is_empty() && !filters.iter().any(|f| name.contains(f.as_str())) {
            continue;
        }
        ran += 1;
        let outcome = std::panic::catch_unwind(test);
        println!(
            "test {name} ... {}",
            if outcome.is_ok() { "ok" } else { "FAILED" }
        );
        if outcome.is_err() {
            failed.push(*name);
        }
    }
    println!(
        "\ntest result: {}. {} passed; {} failed",
        if failed.is_empty() { "ok" } else { "FAILED" },
        ran - failed.len(),
        failed.len()
    );
    std::process::exit(i32::from(!failed.is_empty()));
}

// ---------------------------------------------------------------- stand-in

fn stand_in(dir: &Path) -> ! {
    let args: Vec<String> = std::env::args().skip(1).collect();
    if args == ["--probe"] {
        std::process::exit(0);
    }
    if args.last().is_some_and(|a| a == "sql_student_by_alias") {
        alias(dir);
    }
    if args.last().is_some_and(|a| a == "describe") {
        describe_schema(dir);
    }
    let count = dir.join("count");
    let n = fs::read_to_string(&count)
        .ok()
        .and_then(|c| c.trim().parse::<usize>().ok())
        .unwrap_or(0)
        + 1;
    fs::write(&count, n.to_string()).unwrap();
    fs::write(dir.join(format!("call{n}.args")), args.join("\n")).unwrap();
    let mut input = Vec::new();
    std::io::stdin().read_to_end(&mut input).unwrap();
    fs::write(dir.join(format!("call{n}.stdin")), &input).unwrap();
    let role = std::env::var("ONT_ROLE").unwrap_or_else(|_| "<unset>".to_owned());
    fs::write(dir.join(format!("call{n}.role")), role).unwrap();
    if dir.join("fake.json").exists() {
        fake(dir, &args, &input);
    }
    let answer = fs::read(dir.join(format!("answer{n}.json")))
        .unwrap_or_else(|_| br#"{"status":"refused","code":"stand_in_exhausted"}"#.to_vec());
    std::io::stdout().write_all(&answer).unwrap();
    let refused = serde_json::from_slice::<Value>(&answer)
        .map(|a| a["status"] == "refused")
        .unwrap_or(true);
    std::process::exit(if refused { 2 } else { 0 });
}

/// The question for a pupil is answered apart from the queue and the count, as
/// a store of version 6 does (`unknown_function`), unless the fake store is
/// one of version 7. It leaves one line in `asked`.
fn alias(dir: &Path) -> ! {
    let mut input = Vec::new();
    std::io::stdin().read_to_end(&mut input).unwrap();
    let request: Value = serde_json::from_slice(&input).unwrap();
    let asked = request["parameters"]["alias"].as_str().unwrap();
    assert_eq!(std::env::var("ONT_ROLE").unwrap(), "academy");
    let log = dir.join("asked");
    let before = fs::read_to_string(&log).unwrap_or_default();
    fs::write(&log, format!("{before}{asked}\n")).unwrap();
    let path = dir.join("fake.json");
    let mut state: Value = fs::read(&path)
        .map(|s| serde_json::from_slice(&s).unwrap())
        .unwrap_or(Value::Null);
    let answer = if !state["alias_refusal"].is_null() {
        state["alias_refusal"].clone()
    } else if state["version"] == 7 {
        let rows: Vec<Value> = state["objects"]
            .as_object()
            .unwrap()
            .iter()
            .filter_map(|(slot, o)| Some((slot.strip_prefix("student\t")?, &o["fields"])))
            .filter(|(key, f)| *key == asked || f["slug"] == asked || f["student_id"] == asked)
            .map(|(key, f)| json!({"key": key, "slug": f["slug"]}))
            .collect();
        json!({"function": "sql_student_by_alias", "domain": "academy_memory", "answer": rows, "elapsed_ms": 0})
    } else {
        unknown_function()
    };
    // Another run registers a pupil right after this answer.
    let mut dirty = false;
    if let Some(arrives) = state.as_object_mut().and_then(|s| s.remove("arrives")) {
        state["objects"][arrives["slot"].as_str().unwrap()] =
            json!({"head": "r-other-run", "fields": arrives["fields"]});
        dirty = true;
    }
    if let Some(next_v) = state
        .as_object_mut()
        .and_then(|s| s.remove("flip_version_after_alias"))
    {
        state["version"] = next_v;
        dirty = true;
    }
    if dirty {
        fs::write(&path, state.to_string()).unwrap();
    }
    std::io::stdout()
        .write_all(answer.to_string().as_bytes())
        .unwrap();
    std::process::exit(if answer["status"] == "refused" { 2 } else { 0 });
}

/// Answer `ont describe` apart from the queue and the count, reporting the
/// fake store's schema version (default 6 when unset).
fn describe_schema(dir: &Path) -> ! {
    let mut input = Vec::new();
    std::io::stdin().read_to_end(&mut input).unwrap();
    assert_eq!(std::env::var("ONT_ROLE").unwrap(), "academy");
    let log = dir.join("described");
    let before = fs::read_to_string(&log).unwrap_or_default();
    fs::write(&log, format!("{before}describe\n")).unwrap();
    let path = dir.join("fake.json");
    let state: Value = fs::read(&path)
        .map(|s| serde_json::from_slice(&s).unwrap())
        .unwrap_or(Value::Null);
    let answer = if !state["describe_refusal"].is_null() {
        state["describe_refusal"].clone()
    } else {
        let version = state["version"].as_u64().unwrap_or(6);
        json!({
            "status": "ok",
            "result": {"domains": [{"domain": "academy_memory", "version": version}]},
            "schema": {"academy_memory": {"version": version}}
        })
    };
    std::io::stdout()
        .write_all(answer.to_string().as_bytes())
        .unwrap();
    std::process::exit(if answer["status"] == "refused" { 2 } else { 0 });
}

/// Answer `ont --sql-store <work> get` for `teacher_confirmed` request provenance
/// apart from the academy_memory queue and count, returning a settled current order.
fn work_request_stub() -> ! {
    let mut input = Vec::new();
    std::io::stdin().read_to_end(&mut input).unwrap();
    let request: Value = serde_json::from_slice(&input).unwrap_or(Value::Null);
    let key = request
        .pointer("/id/native_key")
        .and_then(Value::as_str)
        .unwrap_or("");
    let answer = json!({
        "status": "ok",
        "result": {
            "objects": [{
                "head": format!("{key}#0"),
                "observations": [{
                    "revision": format!("{key}#0"),
                    "change": "observation",
                    "fields": {
                        "status": {"kind": "value", "value": "current"},
                        "route": {"kind": "value", "value": "intent"},
                        "kind": {"kind": "value", "value": "order"},
                        "words": {"kind": "value", "value": "invented teacher order"},
                        "words_verified": {"kind": "value", "value": true}
                    }
                }]
            }]
        }
    });
    std::io::stdout()
        .write_all(answer.to_string().as_bytes())
        .unwrap();
    std::process::exit(0);
}

// ---------------------------------------------------------------- fake store

/// A small in-memory engine kept in `fake.json`: `get`, `search` (the filters
/// `eq`, `in` and `all`) and the actions an import applies, with the bounds
/// of the schema that matter to it. A stage made by `Stage::fake` answers
/// from it instead of from the queue.
fn fake(dir: &Path, args: &[String], input: &[u8]) -> ! {
    let path = dir.join("fake.json");
    let mut state: Value = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
    let request: Value = serde_json::from_slice(input).unwrap_or(Value::Null);
    let args: Vec<&str> = args.iter().map(String::as_str).collect();
    let args = match args.as_slice() {
        ["--store", _, rest @ ..] => rest,
        other => other,
    };
    let mut answer = match args {
        ["get"] => fake_get(&state, &request),
        ["search"] => fake_search(&state, &request),
        ["action", "apply"] => fake_apply(&mut state, &request),
        ["action", "batch"] => fake_batch(&mut state, &request),
        // A function answers without a `status` member.
        ["fn", "sql_student_grades"] => {
            grades_answer(&fake_grades(&state, &request["parameters"]["student"]))
        }
        _ => json!({"status": "refused", "code": "stand_in_unknown"}),
    };
    if answer["status"] == "ok" && state["version"].is_u64() {
        answer["schema"] = json!({"academy_memory": {"version": state["version"]}});
    }
    fs::write(&path, state.to_string()).unwrap();
    if args == ["action", "batch"] && dir.join("lose_answer").exists() {
        // The batch is applied and its answer never arrives.
        std::process::exit(2);
    }
    std::io::stdout()
        .write_all(answer.to_string().as_bytes())
        .unwrap();
    std::process::exit(if answer["status"] == "refused" { 2 } else { 0 });
}

/// The rows of `sql_student_grades` on the store of a class (`Stage::class`);
/// the other fake stores answer none.
fn fake_grades(state: &Value, student: &Value) -> Vec<Value> {
    if state["version"].is_null() {
        return Vec::new();
    }
    let text = |v: &Value| match v {
        Value::Null => String::new(),
        Value::String(s) => s.clone(),
        other => other.to_string(),
    };
    state["objects"]
        .as_object()
        .unwrap()
        .iter()
        .filter(|(slot, o)| {
            slot.starts_with("assessment_grade\t")
                && o["fields"]["student"]["native_key"] == *student
        })
        .map(|(_, o)| {
            let f = &o["fields"];
            let state = match &f["written_items"] {
                Value::Bool(true) => "written_pending",
                Value::Bool(false) => "no_written",
                _ => "not_confirmed",
            };
            json!({"ass_no": f["ass_no"], "testing_no": f["testing_no"], "grade_state": state,
                "test_label": f["test_label"], "taken_date": f["taken_date"],
                "server_score": text(&f["server_score"]), "final_score": text(&f["final_score"])})
        })
        .collect()
}

fn fake_slot(ty: &str, key: &str) -> String {
    format!("{ty}\t{key}")
}

fn fake_get(state: &Value, request: &Value) -> Value {
    let ty = request["id"]["object_type"].as_str().unwrap();
    let key = request["id"]["native_key"].as_str().unwrap();
    match state["objects"].get(fake_slot(ty, key)) {
        Some(o) => {
            let mut answer = object(ty, key, o["head"].as_str().unwrap(), o["fields"].clone());
            if o["retracted"] == true {
                answer["result"]["objects"][0]["observations"][1]["change"] = json!("retraction");
            }
            answer
        }
        None => unavailable(),
    }
}

fn fake_matches(filter: &Value, plain: &Value) -> bool {
    if let Some(all) = filter.get("all") {
        return all
            .as_array()
            .unwrap()
            .iter()
            .all(|f| fake_matches(f, plain));
    }
    if let Some(eq) = filter.get("eq") {
        return plain.get(eq[0].as_str().unwrap()) == Some(&eq[1]);
    }
    if let Some(any) = filter.get("in") {
        let wanted = any[1].as_array().unwrap();
        return plain
            .get(any[0].as_str().unwrap())
            .is_some_and(|v| wanted.contains(v));
    }
    true
}

fn fake_search(state: &Value, request: &Value) -> Value {
    let ty = request["object_type"].as_str().unwrap();
    let prefix = fake_slot(ty, "");
    let objects: Vec<(String, Value)> = state["objects"]
        .as_object()
        .unwrap()
        .iter()
        .filter_map(|(slot, o)| {
            let key = slot.strip_prefix(&prefix)?;
            fake_matches(&request["where"], &o["fields"])
                .then(|| (key.to_owned(), o["fields"].clone()))
        })
        .collect();
    found(ty, &objects, None)
}

fn fake_refusal(code: &str, failed: &str) -> Value {
    json!({"status": "refused", "code": code, "failed": [failed], "message": "stand-in", "field": failed})
}

fn fake_apply(state: &mut Value, request: &Value) -> Value {
    let action = request["action_type"].as_str().unwrap();
    let params = request["parameters"].as_object().unwrap();
    if let Some(rid) = request["request_id"].as_str() {
        if let Some(race) = state
            .as_object_mut()
            .and_then(|s| s.remove("arrives_on_apply"))
            && action == "register_student"
        {
            let slot = race["slot"].as_str().unwrap().to_owned();
            state["objects"][slot] = json!({"head": "r-race", "fields": race["fields"]});
            state["requests"][rid] = race["params"].clone();
        }
        if state["always_reuse_register"] == true && action == "register_student" {
            return json!({"status": "refused", "code": "request_id_reused", "field": "", "message": "request_id already used"});
        }
        if let Some(prev) = state["requests"].get(rid) {
            if prev == &request["parameters"] {
                return applied("already_applied");
            }
            return json!({"status": "refused", "code": "request_id_reused", "field": "", "message": "request_id already used"});
        }
    }
    let native = |name: &str| {
        params
            .get(name)
            .and_then(|v| v["native_key"].as_str())
            .map(str::to_owned)
    };
    let (ty, target) = match action {
        "register_student" | "set_surface" | "close_lesson_day" => ("student", "student"),
        "bind_textbook" | "retire_binding" => ("textbook_binding", "binding"),
        "open_reminder" | "close_reminder" => ("reminder", "reminder"),
        "write_lesson_note" => ("lesson_note", "note"),
        "record_observation" => ("observation", "observation"),
        "prepare_counseling" | "record_counseling" => ("counseling", "counseling"),
        "log_inquiry" | "request_approval" => ("inquiry", "inquiry"),
        other => panic!("the fake store does not know {other}"),
    };
    let key = native(target).unwrap();
    let exists =
        |state: &Value, ty: &str, key: &str| state["objects"].get(fake_slot(ty, key)).is_some();
    if action != "register_student"
        && let Some(student) = native("student")
        && !exists(state, "student", &student)
    {
        return fake_refusal("submission_criteria", "student_missing");
    }
    let slot = fake_slot(ty, &key);
    let mut fields = state["objects"]
        .get(&slot)
        .map_or_else(|| json!({}), |o| o["fields"].clone());
    let too_long = |name: &str, max: usize| {
        params
            .get(name)
            .and_then(Value::as_str)
            .is_some_and(|v| v.len() > max)
    };
    let merge = |fields: &mut Value, skip: &str| {
        for (name, v) in params {
            if name != skip {
                fields[name] = v.clone();
            }
        }
    };
    match action {
        "register_student" => {
            if too_long("name", 100) {
                return fake_refusal("invalid_parameter", "name");
            }
            merge(&mut fields, "student");
        }
        "set_surface" => {
            if too_long("surface", 2000) {
                return fake_refusal("invalid_parameter", "surface");
            }
            fields["surface"] = params["surface"].clone();
        }
        "bind_textbook" => merge(&mut fields, "binding"),
        "retire_binding" => {
            if !exists(state, ty, &key) {
                return fake_refusal("submission_criteria", "binding_missing");
            }
            fields["status"] = json!("retired");
        }
        "open_reminder" => {
            if too_long("text", 600) {
                return fake_refusal("invalid_parameter", "text");
            }
            merge(&mut fields, "reminder");
            fields["status"] = json!("open");
        }
        "close_reminder" => {
            if fields["status"] != "open" {
                return fake_refusal("submission_criteria", "reminder_not_open");
            }
            fields["status"] = json!("closed");
        }
        "write_lesson_note" => {
            if too_long("text", 8000) {
                return fake_refusal("invalid_parameter", "text");
            }
            merge(&mut fields, "note");
        }
        "record_observation" => merge(&mut fields, "observation"),
        "prepare_counseling" | "record_counseling" => merge(&mut fields, "counseling"),
        "log_inquiry" => merge(&mut fields, "inquiry"),
        "request_approval" => fields["state"] = json!("pending_approval"),
        _ => {
            fields["memory_as_of"] = params["lesson_date"].clone();
            fields["updated_at"] = params["updated_at"].clone();
        }
    }
    let counter = state["counter"].as_u64().unwrap() + 1;
    state["counter"] = json!(counter);
    state["objects"][&slot] = json!({"head": format!("r{counter}"), "fields": fields});
    state["applied"]
        .as_array_mut()
        .unwrap()
        .push(json!({"action": action, "key": key}));
    if let Some(rid) = request["request_id"].as_str() {
        if state["requests"].is_null() {
            state["requests"] = json!({});
        }
        state["requests"][rid] = request["parameters"].clone();
    }
    if action == "register_student"
        && let Some(next_v) = state
            .as_object_mut()
            .and_then(|s| s.remove("flip_version_to"))
    {
        state["version"] = next_v;
    }
    applied("applied")
}

/// `action batch` on the fake store: the grade actions in order, all or none;
/// a request id already applied answers `already_applied`.
fn fake_batch(state: &mut Value, request: &Value) -> Value {
    let rid = request["request_id"].as_str().unwrap().to_owned();
    if let Some(items) = state["batches"].get(&rid) {
        return json!({"status": "ok", "result": {"outcome": "already_applied", "request_id": rid, "items": items}});
    }
    let mut next = state.clone();
    let mut items = Vec::new();
    for (i, item) in request["actions"].as_array().unwrap().iter().enumerate() {
        if let Err(mut refusal) = fake_grade_action(&mut next, item) {
            refusal["item"] = json!(i);
            return refusal;
        }
        items.push(json!({"outcome": "applied", "action_type": item["action_type"]}));
    }
    next["batches"][&rid] = json!(items);
    *state = next;
    json!({"status": "ok", "result": {"outcome": "applied", "request_id": rid, "items": items}})
}

fn fake_grade_action(state: &mut Value, item: &Value) -> Result<(), Value> {
    let action = item["action_type"].as_str().unwrap();
    let p = item["parameters"].as_object().unwrap();
    let key = p["grade"]["native_key"].as_str().unwrap().to_owned();
    let slot = fake_slot("assessment_grade", &key);
    let live = state["objects"]
        .get(&slot)
        .filter(|o| o["retracted"] != true)
        .map(|o| o["fields"].clone());
    let text = |name: &str| p.get(name).and_then(Value::as_str).unwrap_or("");
    let unconfirmed = || text("provenance") != "teacher_confirmed";
    let mut fields = live.clone().unwrap_or_else(|| json!({}));
    let describe = |fields: &mut Value| {
        for name in ["test_label", "taken_date"] {
            if let Some(v) = p.get(name) {
                fields[name] = v.clone();
            }
        }
    };
    let retract = action == "withdraw_grade";
    match action {
        "open_grade" => {
            if live.is_some() {
                return Err(fake_refusal("revision_conflict", "grade"));
            }
            let student = p["student"]["native_key"].as_str().unwrap();
            if state["objects"]
                .get(fake_slot("student", student))
                .is_none()
            {
                return Err(fake_refusal("submission_criteria", "student_missing"));
            }
            for name in ["student", "ass_no", "testing_no"] {
                fields[name] = p[name].clone();
            }
            describe(&mut fields);
        }
        "record_server_score" => {
            if live.is_none() {
                return Err(fake_refusal("submission_criteria", "grade_missing"));
            }
            if p["server_score"].as_i64().unwrap() < 0 {
                return Err(fake_refusal("submission_criteria", "score_negative"));
            }
            for name in ["server_score", "server_observed_at"] {
                fields[name] = p[name].clone();
            }
            describe(&mut fields);
        }
        "record_no_written_items" => {
            if live.is_none() {
                return Err(fake_refusal("rule_reference_unavailable", "grade"));
            }
            if fields.get("final_score").is_some() {
                return Err(fake_refusal("submission_criteria", "grade_already_final"));
            }
            if fields.get("written_request").is_some() {
                return Err(fake_refusal(
                    "submission_criteria",
                    "written_already_marked",
                ));
            }
            fields["written_items"] = json!(false);
            describe(&mut fields);
        }
        "mark_written_items" => {
            if live.is_none() {
                return Err(fake_refusal("rule_reference_unavailable", "grade"));
            }
            if unconfirmed() {
                return Err(fake_refusal("submission_criteria", "grade_unconfirmed"));
            }
            if fields.get("final_score").is_some() {
                return Err(fake_refusal("submission_criteria", "grade_already_final"));
            }
            fields["written_items"] = json!(true);
            fields["written_request"] = p["written_request"].clone();
            fields["written_at"] = p["written_at"].clone();
            describe(&mut fields);
        }
        "record_final_score" => {
            if live.is_none() {
                return Err(fake_refusal("submission_criteria", "grade_missing"));
            }
            if unconfirmed() {
                return Err(fake_refusal("submission_criteria", "grade_unconfirmed"));
            }
            if p["final_score"].as_i64().unwrap() < 0 {
                return Err(fake_refusal("submission_criteria", "score_negative"));
            }
            for name in ["final_score", "basis", "final_request", "final_at"] {
                fields[name] = p[name].clone();
            }
            describe(&mut fields);
        }
        "withdraw_grade" => {
            if live.is_none() {
                return Err(fake_refusal("submission_criteria", "grade_missing"));
            }
            if unconfirmed() {
                return Err(fake_refusal("submission_criteria", "grade_unconfirmed"));
            }
            fields = json!({});
        }
        other => panic!("the fake store does not know {other}"),
    }
    let counter = state["counter"].as_u64().unwrap() + 1;
    state["counter"] = json!(counter);
    state["objects"][&slot] =
        json!({"head": format!("r{counter}"), "fields": fields, "retracted": retract});
    state["applied"]
        .as_array_mut()
        .unwrap()
        .push(json!({"action": action, "key": key}));
    Ok(())
}

struct Stage {
    dir: PathBuf,
    engine: PathBuf,
    queued: usize,
}

struct Out {
    code: i32,
    stdout: String,
    stderr: String,
}

impl Out {
    fn json(&self) -> Value {
        serde_json::from_str(self.stdout.trim()).unwrap_or_else(|_| panic!("{}", self.stdout))
    }
    fn error(&self) -> Value {
        let line: Value = serde_json::from_str(self.stderr.trim())
            .unwrap_or_else(|_| panic!("stderr: {}", self.stderr));
        line["error"].clone()
    }
}

impl Stage {
    fn new() -> Self {
        let dir = std::env::temp_dir().join(format!(
            "edu-academy-memory-cli-{}-{}",
            std::process::id(),
            NEXT.fetch_add(1, Ordering::SeqCst)
        ));
        fs::DirBuilder::new()
            .recursive(true)
            .mode(0o700)
            .create(&dir)
            .unwrap();
        let exe = std::env::current_exe().unwrap();
        let script = dir.join("engine");
        let quoted = exe.display().to_string().replace('\'', r"'\''");
        fs::write(&script, format!("#!/bin/sh\nexec '{quoted}' \"$@\"\n")).unwrap();
        fs::set_permissions(&script, fs::Permissions::from_mode(0o700)).unwrap();
        let runs = Command::new(&script)
            .arg("--probe")
            .env(MODE, &dir)
            .status()
            .is_ok_and(|s| s.success());
        let engine = if runs { script } else { exe };
        Self {
            dir,
            engine,
            queued: 0,
        }
    }
    /// A stage whose engine is the fake store, empty.
    fn fake() -> Self {
        let stage = Self::new();
        fs::write(
            stage.dir.join("fake.json"),
            json!({"counter": 0, "objects": {}, "applied": [], "batches": {}}).to_string(),
        )
        .unwrap();
        stage
    }
    /// The fake store of a version with the objects of `class`.
    fn class(version: u64, objects: &[class::Object]) -> Self {
        let stage = Self::fake();
        stage.change(|state| {
            state["version"] = json!(version);
            for (n, o) in objects.iter().enumerate() {
                state["objects"][fake_slot(o.ty, &o.key)] =
                    json!({"head": format!("h{n}"), "fields": o.fields});
            }
        });
        stage
    }
    fn change(&self, change: impl FnOnce(&mut Value)) {
        let mut state = self.store();
        change(&mut state);
        fs::write(self.dir.join("fake.json"), state.to_string()).unwrap();
    }
    fn run_line(&self, line: &[String]) -> Out {
        self.run(&line.iter().map(String::as_str).collect::<Vec<_>>())
    }
    /// The keys of the store's pupils.
    fn pupils(&self) -> Vec<String> {
        let store = self.store();
        let slots = store["objects"].as_object().unwrap().keys();
        slots
            .filter_map(|slot| slot.strip_prefix("student\t"))
            .map(str::to_owned)
            .collect()
    }
    /// The fake store as it is now.
    fn store(&self) -> Value {
        serde_json::from_slice(&fs::read(self.dir.join("fake.json")).unwrap()).unwrap()
    }
    /// The fields of one object of the fake store.
    fn stored(&self, ty: &str, key: &str) -> Option<Value> {
        self.store()["objects"]
            .get(fake_slot(ty, key))
            .map(|o| o["fields"].clone())
    }
    /// The actions applied so far, in order.
    fn applied_actions(&self) -> Vec<String> {
        self.store()["applied"]
            .as_array()
            .unwrap()
            .iter()
            .map(|a| a["action"].as_str().unwrap().to_owned())
            .collect()
    }
    /// A workspace of the stage's own: the files under `ws/`; its path.
    fn workspace(&self, files: &[(&str, &str)]) -> PathBuf {
        let root = self.dir.join("ws");
        for (name, text) in files {
            let path = root.join(name);
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(path, text).unwrap();
        }
        root
    }
    fn answer(&mut self, answer: Value) {
        self.queued += 1;
        fs::write(
            self.dir.join(format!("answer{}.json", self.queued)),
            answer.to_string(),
        )
        .unwrap();
    }
    fn run(&self, args: &[&str]) -> Out {
        self.run_with(&self.engine, args)
    }
    fn run_with(&self, engine: &Path, args: &[&str]) -> Out {
        let mut cmd = Command::new(BIN);
        if args.first() == Some(&"grade") {
            cmd.arg("--store").arg(&self.dir);
        }
        let out = cmd
            .args(args)
            .env("EDU_ONT_BIN", engine)
            .env(MODE, &self.dir)
            .env_remove("EDU_ACADEMY_SESSION")
            .env_remove("EDU_ACADEMY_STORE")
            .output()
            .unwrap();
        Out {
            code: out.status.code().unwrap_or(-1),
            stdout: String::from_utf8(out.stdout).unwrap(),
            stderr: String::from_utf8(out.stderr).unwrap(),
        }
    }
    fn run_with_session(&self, session: &str, args: &[&str]) -> Out {
        let mut cmd = Command::new(BIN);
        if args.first() == Some(&"grade") {
            cmd.arg("--store").arg(&self.dir);
        }
        let out = cmd
            .args(args)
            .env("EDU_ONT_BIN", &self.engine)
            .env(MODE, &self.dir)
            .env("EDU_ACADEMY_SESSION", session)
            .env_remove("EDU_ACADEMY_STORE")
            .output()
            .unwrap();
        Out {
            code: out.status.code().unwrap_or(-1),
            stdout: String::from_utf8(out.stdout).unwrap(),
            stderr: String::from_utf8(out.stderr).unwrap(),
        }
    }
    fn calls(&self) -> usize {
        fs::read_to_string(self.dir.join("count"))
            .ok()
            .and_then(|c| c.trim().parse().ok())
            .unwrap_or(0)
    }
    /// The raw arguments passed to call n, joined by newlines.
    fn raw_args(&self, n: usize) -> String {
        fs::read_to_string(self.dir.join(format!("call{n}.args"))).unwrap()
    }
    /// The command arguments (after `--store <path>`) and the request of call n.
    fn call(&self, n: usize) -> (String, Value) {
        let raw = self.raw_args(n);
        let args = raw
            .strip_prefix("--store\n")
            .and_then(|rest| rest.split_once('\n').map(|(_, cmd)| cmd))
            .unwrap_or_else(|| panic!("call {n} did not pass --store <path>: {raw:?}"))
            .to_owned();
        let input = fs::read(self.dir.join(format!("call{n}.stdin"))).unwrap();
        (args, serde_json::from_slice(&input).unwrap())
    }
    fn file(&self, name: &str, text: &str) -> String {
        let path = self.dir.join(name);
        fs::write(&path, text).unwrap();
        format!("@{}", path.display())
    }
}

impl Drop for Stage {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.dir);
    }
}

fn namespace() -> Value {
    serde_json::from_str::<Value>(SCHEMA).unwrap()["namespace"].clone()
}
fn id(ty: &str, key: &str) -> Value {
    json!({"object_type": ty, "namespace": namespace(), "native_key": key})
}
fn fields(plain: &Value) -> Value {
    let mut out = Map::new();
    for (name, v) in plain.as_object().unwrap() {
        out.insert(name.clone(), json!({"kind": "value", "value": v}));
    }
    Value::Object(out)
}
fn unavailable() -> Value {
    json!({"status": "refused", "code": "unavailable"})
}
fn object(ty: &str, key: &str, head: &str, plain: Value) -> Value {
    json!({"status": "ok", "result": {"kind": "objects", "objects": [{
        "head": head,
        "id": id(ty, key),
        "observations": [
            {"revision": "older#0", "fields": {}},
            {"revision": head, "fields": fields(&plain)}
        ]
    }]}})
}
fn found(ty: &str, objects: &[(String, Value)], continuation: Option<&str>) -> Value {
    let objects: Vec<Value> = objects
        .iter()
        .map(|(key, plain)| json!({"id": id(ty, key), "head": {"fields": fields(plain)}}))
        .collect();
    json!({"status": "ok", "result": {"kind": "object_set", "objects": objects, "continuation": continuation}})
}
/// The answer of `ont fn sql_student_grades`: no `status` member on success.
fn grades_answer(rows: &[Value]) -> Value {
    json!({"function": "sql_student_grades", "domain": "academy_memory", "answer": rows, "elapsed_ms": 0})
}
/// What a store before version 5 answers to the function.
fn unknown_function() -> Value {
    json!({"status": "refused", "code": "unknown_function", "field": "/name",
           "message": "a function of a domain listed by describe"})
}
fn grade_row(ass_no: &str, testing_no: &str, state: &str, label: &str) -> Value {
    json!({
        "ass_no": ass_no, "testing_no": testing_no, "test_label": label,
        "taken_date": "2040-03-01", "grade_state": state,
        "score_of_record": if state == "final" { "53" } else { "" },
        "final_score": if state == "final" { "53" } else { "" },
        "server_score": "79", "basis": "", "final_request": "", "final_at": "",
        "written_request": "", "server_observed_at": "", "written_at": ""
    })
}
fn applied(outcome: &str) -> Value {
    json!({"status": "ok", "result": {"outcome": outcome}})
}
fn student(slug: &str, extra: Value) -> Value {
    let mut plain = json!({"slug": slug, "name": "Invented Name", "status": "active"});
    for (k, v) in extra.as_object().unwrap() {
        plain[k] = v.clone();
    }
    object("student", slug, "act-rq-s#0", plain)
}

// ---------------------------------------------------------------- tests

fn refuses_bad_input_before_any_call() {
    let stage = Stage::new();
    let too_long = "s".repeat(33);
    for args in [
        vec!["brief", "Bad Slug"],
        vec!["brief", too_long.as_str()],
        vec!["brief", "stu-ä"],
        vec!["due", "stu-a", "2040-1-2"],
        vec![
            "observed",
            "stu-a",
            "dailytest",
            "2040-01-02",
            "--at",
            "2040-01-02 03:04:05",
            "--summary",
            "x",
        ],
        vec![
            "observed",
            "stu-a",
            "dailytest",
            "2040-01-02",
            "--at",
            "2040-01-02T03:04:05+09:00",
            "--summary",
            "x",
        ],
        vec![
            "observed",
            "stu-a",
            "nonsense",
            "2040-01-02",
            "--at",
            "2040-01-02T03:04:05Z",
            "--summary",
            "x",
        ],
        vec![
            "bind",
            "stu-a",
            "12",
            "--label",
            "L",
            "--provenance",
            "planned",
            "--at",
            "2040-01-02",
        ],
        vec!["show", "lesson", "k"],
        vec![
            "remind",
            "open",
            "has space",
            "--text",
            "t",
            "--provenance",
            "planned",
        ],
    ] {
        let out = stage.run(&args);
        assert_eq!(out.code, 2, "{args:?} {}", out.stderr);
        assert_eq!(out.error()["code"], "invalid_input", "{args:?}");
        assert!(out.stdout.is_empty());
    }
    for args in [
        vec!["brief"],
        vec!["nonsense"],
        vec!["note", "stu-a", "2040-01-02", "--text", "t"],
        vec![
            "counsel",
            "result",
            "stu-a",
            "2040-01-02",
            "--result",
            "not a file",
        ],
        vec!["surface", "stu-a", "--text", "a", "--text", "b"],
    ] {
        let out = stage.run(&args);
        assert_eq!(out.code, 2, "{args:?}");
        assert_eq!(out.error()["code"], "usage", "{args:?}");
    }
    assert_eq!(stage.calls(), 0);
}

fn an_engine_that_cannot_run_is_engine_missing() {
    let stage = Stage::new();
    let out = stage.run_with(&stage.dir.join("no-engine"), &["roster"]);
    assert_eq!(out.code, 3);
    assert_eq!(out.error()["code"], "engine_missing");
    let out = stage.run_with(
        &stage.dir.join("no-engine"),
        &["day-close", "2040-01-02", "stu-a"],
    );
    assert_eq!(out.code, 3);
}

const AT: &str = "2040-01-02T03:04:05Z";

fn observed_args(summary: &str) -> Vec<String> {
    [
        "observed",
        "stu-a",
        "dailytest",
        "2040-01-02",
        "--at",
        AT,
        "--summary",
        summary,
        "--tool",
        "tool-x",
    ]
    .map(str::to_owned)
    .to_vec()
}

fn observed_applies_once_then_already_applied() {
    let mut stage = Stage::new();
    let key = format!("stu-a|dailytest|2040-01-02|{AT}");
    stage.answer(unavailable());
    stage.answer(applied("applied"));
    let args = observed_args("seven of ten");
    let args: Vec<&str> = args.iter().map(String::as_str).collect();
    let out = stage.run(&args);
    assert_eq!(out.code, 0, "{}", out.stderr);
    assert_eq!(
        out.json(),
        json!({"action": "record_observation", "key": key, "outcome": "applied"})
    );
    let (argv, get) = stage.call(1);
    assert_eq!(argv, "get");
    assert_eq!(get["id"], id("observation", &key));
    let (argv, apply) = stage.call(2);
    assert_eq!(argv, "action\napply");
    assert_eq!(apply["action_type"], "record_observation");
    let rid = apply["request_id"].as_str().unwrap();
    assert!(rid.starts_with("eam-") && rid.len() == 64, "{rid}");
    assert!(
        rid.bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
    );
    assert_eq!(
        apply["parameters"],
        json!({
            "observation": id("observation", &key),
            "student": id("student", "stu-a"),
            "kind": "dailytest",
            "lesson_date": "2040-01-02",
            "observed_at": AT,
            "summary": "seven of ten",
            "tool": "tool-x",
        })
    );
    // The same call again: the store holds every value, so nothing is applied.
    stage.answer(object(
        "observation",
        &key,
        "act-rq-o#0",
        json!({"student": id("student", "stu-a"), "kind": "dailytest", "lesson_date": "2040-01-02",
               "observed_at": AT, "summary": "seven of ten", "tool": "tool-x"}),
    ));
    let out = stage.run(&args);
    assert_eq!(out.json()["outcome"], "already_applied");
    assert_eq!(stage.calls(), 3);
}

fn observed_before_lesson_date() {
    let stage = Stage::new();
    // The lesson date 2040-01-02 starts at 2040-01-01T15:00:00Z (Asia/Seoul).
    for (date, at, summary) in [
        ("2040-01-02", "2040-01-01T14:59:59Z", "seven of ten"),
        ("2040-01-02", "2039-12-31T00:00:00Z", "seven of ten"),
        (
            "2040-03-01",
            "2040-02-29T14:59:59Z",
            "UNAVAILABLE no record",
        ),
        (
            "2041-01-01",
            "2040-12-31T14:59:59Z",
            "UNAVAILABLE no record",
        ),
    ] {
        let out = stage.run(&[
            "observed",
            "stu-a",
            "dailytest",
            date,
            "--at",
            at,
            "--summary",
            summary,
        ]);
        assert_eq!(out.code, 2, "{date} {at} {}", out.stderr);
        let error = out.error();
        assert_eq!(error["code"], "observed_before_lesson_date", "{date} {at}");
        assert_eq!(error["field"], "--at");
        assert!(out.stdout.is_empty());
    }
    assert_eq!(stage.calls(), 0, "a refused call writes and reads nothing");

    // On the start itself, and after it, the reading is recorded as before.
    for (date, at) in [
        ("2040-01-02", "2040-01-01T15:00:00Z"),
        ("2040-03-01", "2040-02-29T15:00:00Z"),
        ("2040-01-02", "2040-01-03T00:00:00Z"),
    ] {
        let mut stage = Stage::new();
        stage.answer(unavailable());
        stage.answer(applied("applied"));
        let out = stage.run(&[
            "observed",
            "stu-a",
            "dailytest",
            date,
            "--at",
            at,
            "--summary",
            "x",
        ]);
        assert_eq!(out.code, 0, "{date} {at} {}", out.stderr);
        assert_eq!(out.json()["outcome"], "applied");
    }
}

fn note_request_id(stage: &mut Stage, current: Value, text: &str) -> String {
    stage.answer(current);
    stage.answer(applied("applied"));
    let before = stage.calls();
    let out = stage.run(&[
        "note",
        "stu-a",
        "2040-01-02",
        "--provenance",
        "teacher_confirmed",
        "--text",
        text,
    ]);
    assert_eq!(out.code, 0, "{}", out.stderr);
    let (_, apply) = stage.call(before + 2);
    apply["request_id"].as_str().unwrap().to_owned()
}

fn request_id_follows_head_and_file_contents() {
    let mut stage = Stage::new();
    let one = stage.file("one.txt", "an invented note");
    let two = stage.file("two.txt", "an invented note");
    let first = note_request_id(&mut stage, unavailable(), &one);
    let same = note_request_id(&mut stage, unavailable(), &two);
    assert_eq!(first, same, "a file enters the hash by its contents");
    let literal = note_request_id(&mut stage, unavailable(), "an invented note");
    assert_eq!(first, literal);
    let stored = object(
        "lesson_note",
        "stu-a|2040-01-02",
        "act-rq-n#0",
        json!({"student": id("student", "stu-a"), "lesson_date": "2040-01-02", "text": "older", "provenance": "teacher_confirmed"}),
    );
    let after = note_request_id(&mut stage, stored, &one);
    assert_ne!(first, after, "the head revision enters the hash");
    let (_, apply) = stage.call(2);
    assert_eq!(apply["parameters"]["text"], "an invented note");
}

fn student_status_is_required_only_when_new() {
    let mut stage = Stage::new();
    stage.answer(unavailable());
    let out = stage.run(&["student", "stu-a", "--name", "Invented Name"]);
    assert_eq!(out.code, 2);
    assert_eq!(out.error()["field"], "--status");
    assert_eq!(stage.calls(), 1);
    stage.answer(student("stu-a", json!({"status": "paused"})));
    stage.answer(applied("applied"));
    let out = stage.run(&[
        "student",
        "stu-a",
        "--name",
        "Another Name",
        "--class-slot",
        "slot-1",
    ]);
    assert_eq!(out.json()["outcome"], "applied");
    let (_, apply) = stage.call(3);
    assert_eq!(apply["action_type"], "register_student");
    assert_eq!(
        apply["parameters"],
        json!({"student": id("student", "stu-a"), "slug": "stu-a", "name": "Another Name", "status": "paused", "class_slot": "slot-1"})
    );
    stage.answer(student("stu-a", json!({"class_slot": "slot-1"})));
    let out = stage.run(&[
        "student",
        "stu-a",
        "--name",
        "Invented Name",
        "--class-slot",
        "slot-1",
    ]);
    assert_eq!(out.json()["outcome"], "already_applied");
    assert_eq!(stage.calls(), 4);
}

fn every_engine_call_claims_the_academy_role() {
    let stage = Stage::fake();
    let write = [
        "student",
        "stu-a",
        "--name",
        "Invented Student",
        "--status",
        "active",
    ];
    let mut with_lead = Command::new(BIN);
    with_lead.env("ONT_ROLE", "lead");
    let mut without = Command::new(BIN);
    without.env_remove("ONT_ROLE");
    let mut before = 0;
    for (mut command, outcome) in [(with_lead, "applied"), (without, "already_applied")] {
        let out = command
            .args(write)
            .env("EDU_ONT_BIN", &stage.engine)
            .env(MODE, &stage.dir)
            .env_remove("EDU_ACADEMY_SESSION")
            .output()
            .unwrap();
        let stdout = String::from_utf8(out.stdout).unwrap();
        assert_eq!(out.status.code(), Some(0), "{stdout}");
        let answer: Value = serde_json::from_str(stdout.trim()).unwrap();
        assert_eq!(answer["outcome"], outcome);
        assert!(stage.calls() > before);
        before = stage.calls();
    }
    for n in 1..=stage.calls() {
        let role = fs::read_to_string(stage.dir.join(format!("call{n}.role"))).unwrap();
        assert_eq!(role, "academy", "call {n}");
    }
}

fn bind_passes_active_and_checks_its_time() {
    let mut stage = Stage::new();
    stage.answer(unavailable());
    stage.answer(applied("applied"));
    let out = stage.run(&[
        "bind",
        "stu-a",
        "1234",
        "--label",
        "Invented Book 1-2 (full label)",
        "--provenance",
        "server_observed",
        "--at",
        AT,
    ]);
    assert_eq!(
        out.json(),
        json!({"action": "bind_textbook", "key": "stu-a|1234", "outcome": "applied"})
    );
    let (_, apply) = stage.call(2);
    assert_eq!(apply["parameters"]["status"], "active");
    assert_eq!(apply["parameters"]["observed_at"], AT);
    assert_eq!(
        apply["parameters"]["binding"],
        id("textbook_binding", "stu-a|1234")
    );
    let out = stage.run(&[
        "bind",
        "stu-a",
        "1234",
        "--label",
        "L",
        "--provenance",
        "planned",
        "--status",
        "retired",
    ]);
    assert_eq!(out.error()["code"], "invalid_input");
    assert_eq!(stage.calls(), 2);
}

fn an_engine_refusal_is_passed_on() {
    let mut stage = Stage::new();
    stage.answer(unavailable());
    stage.answer(json!({"status": "refused", "code": "submission_criteria", "failed": ["student_missing"],
        "message": "Apply register_student for this student first.", "trust_limit": "not passed on"}));
    let out = stage.run(&["surface", "stu-z", "--text", "facts"]);
    assert_eq!(out.code, 2);
    assert!(out.stdout.is_empty());
    let error = out.error();
    assert_eq!(error["code"], "submission_criteria");
    assert!(
        error["detail"]
            .as_str()
            .unwrap()
            .contains("student_missing")
    );
    assert_eq!(out.stderr.lines().count(), 1);
    assert!(!out.stderr.contains("trust_limit"));
}

fn brief_stays_within_its_budgets() {
    let mut stage = Stage::new();
    stage.answer(student(
        "stu-a",
        json!({"memory_as_of": "2040-01-01", "surface": "가".repeat(666)}),
    ));
    let bindings: Vec<(String, Value)> = (0..10)
        .map(|i| (format!("stu-a|{}", 100 - i), json!({"book_no": format!("{}", 100 - i), "course_key": "CK-1", "book_label": "L".repeat(600), "status": "active"})))
        .collect();
    stage.answer(found("textbook_binding", &bindings, None));
    let observation = |i: usize| {
        let at = format!("2040-01-{:02}T10:00:00Z", i + 1);
        (
            format!("stu-a|dailytest|2040-01-{:02}|{at}", i + 1),
            json!({"kind": "dailytest", "lesson_date": format!("2040-01-{:02}", i + 1), "observed_at": at, "summary": format!("{i} {}", "s\n".repeat(750))}),
        )
    };
    let first: Vec<_> = (0..10).map(observation).collect();
    let second: Vec<_> = (10..20).map(observation).collect();
    stage.answer(found("observation", &first, Some("c1:next")));
    stage.answer(found("observation", &second, None));
    let notes: Vec<_> = (0..5)
        .map(|i| (format!("stu-a|2040-01-{:02}", i + 1), json!({"lesson_date": format!("2040-01-{:02}", i + 1), "provenance": "teacher_confirmed", "text": "n".repeat(8000)})))
        .collect();
    stage.answer(found("lesson_note", &notes, None));
    let mut reminders: Vec<_> = (0..30)
        .map(|i| {
            (
                format!("r-{i:02}"),
                json!({"text": "t".repeat(600), "status": "open"}),
            )
        })
        .collect();
    reminders.push((
        "r-other".to_owned(),
        json!({"student": id("student", "stu-b"), "text": "other", "status": "open"}),
    ));
    stage.answer(found("reminder", &reminders, None));
    let counselings: Vec<_> = (0..4)
        .map(|i| (format!("stu-a|2040-02-{:02}", i + 1), json!({"date": format!("2040-02-{:02}", i + 1), "status": "prepared", "purpose": "p".repeat(600)})))
        .collect();
    stage.answer(found("counseling", &counselings, None));
    let inquiries: Vec<_> = (1..=6)
        .map(|i| {
            (
                format!("stu-a|2040-02-05|{i}"),
                json!({
                    "student": id("student", "stu-a"),
                    "received_on": "2040-02-05",
                    "state": "open",
                    "topic": "schedule",
                    "asker_role": "parent",
                    "summary": format!("ask {i} {}", "q".repeat(200))
                }),
            )
        })
        .collect();
    stage.answer(found("inquiry", &inquiries, None));
    let grades: Vec<Value> = (0..8)
        .map(|i| {
            grade_row(
                "11",
                &format!("{}", 9_000_000 + i),
                "not_confirmed",
                &"g".repeat(300),
            )
        })
        .collect();
    stage.answer(grades_answer(&grades));

    let out = stage.run(&["brief", "stu-a"]);
    assert_eq!(out.code, 0, "{}", out.stderr);
    let brief = out.stdout;
    assert!(brief.len() <= 6800, "{}", brief.len());
    let headings: Vec<&str> = brief.lines().filter(|l| l.starts_with("## ")).collect();
    assert_eq!(headings.len(), 8);
    assert!(headings.iter().all(|h| h.len() <= 40));
    assert_eq!(headings[4], "## grades (6 first)");
    let parts: Vec<&str> = brief.split("\n\n").collect();
    assert_eq!(parts.len(), 8);
    // Each section's bytes: the split took the blank line between two
    // sections, the newline ending one and the separator opening the next.
    let mut total = 0;
    for (index, (part, budget)) in parts
        .iter()
        .zip([1000, 700, 2000, 1200, 800, 400, 300, 400])
        .enumerate()
    {
        let size = part.len() + usize::from(index > 0) + usize::from(index < 7);
        assert!(size <= budget, "{size} {part}");
        total += size;
    }
    assert_eq!(total, brief.len());
    let entries = |part: &str, bound: usize| {
        for line in part.lines().filter(|l| l.starts_with("- ")) {
            assert!(line.len() < bound, "{line}");
        }
    };
    entries(parts[1], 160);
    entries(parts[2], 180);
    entries(parts[3], 370);
    entries(parts[4], 120);
    entries(parts[5], 110);
    entries(parts[6], 120);
    entries(parts[7], 130);
    // The surface is cut with its count; the whole is read by show.
    let surface = parts[0]
        .lines()
        .find(|l| l.starts_with("surface: "))
        .unwrap();
    let (kept, rest) = surface["surface: ".len()..].split_once("… (+").unwrap();
    let left_out: usize = rest.trim_end_matches(" bytes)").parse().unwrap();
    assert_eq!(kept.len() + left_out, 1998);
    assert!(parts[0].contains("memory_as_of: 2040-01-01"));
    // Bindings by book number, cut, the rest counted.
    let first_binding = parts[1].lines().nth(1).unwrap();
    assert!(
        first_binding.starts_with("- book_no=91 course_key=CK-1 label=LLL"),
        "{first_binding}"
    );
    assert!(
        parts[1]
            .lines()
            .last()
            .unwrap()
            .ends_with(" more; due stu-a <date>)"),
        "{}",
        parts[1]
    );
    // The 12 newest observations, newest first, continuation followed.
    let (_, page) = stage.call(4);
    assert_eq!(page["continuation"], "c1:next");
    let observations: Vec<&str> = parts[2].lines().skip(1).collect();
    assert!(
        observations[0].starts_with("- dailytest 2040-01-20 2040-01-20T10:00:00Z: 19 s s"),
        "{}",
        observations[0]
    );
    let shown_obs = observations.iter().filter(|l| l.starts_with("- ")).count();
    assert!(shown_obs <= 12);
    assert_eq!(
        observations.last().copied().unwrap(),
        format!("(+{} more; ont search observation)", 20 - shown_obs)
    );
    let count = |l: &str| -> usize {
        l.rsplit_once("(+")
            .unwrap()
            .1
            .trim_end_matches(" bytes)")
            .parse()
            .unwrap()
    };
    let kept = observations[0]
        .split_once(": ")
        .unwrap()
        .1
        .split_once('…')
        .unwrap()
        .0;
    assert_eq!(kept.len() + count(observations[0]), "19 ".len() + 1500);
    assert!(
        parts[3]
            .lines()
            .nth(1)
            .unwrap()
            .starts_with("- 2040-01-05 teacher_confirmed: nnn")
    );
    let shown_notes = parts[3].lines().filter(|l| l.starts_with("- ")).count();
    assert_eq!(
        parts[3].lines().last().unwrap(),
        format!("(+{} more; ont search lesson_note)", 5 - shown_notes)
    );
    // The first six grades, the two left out counted once with how to read on.
    let grade_lines: Vec<&str> = parts[4].lines().skip(1).collect();
    assert_eq!(grade_lines.len(), 7, "{}", parts[4]);
    assert!(
        grade_lines[0]
            .starts_with("- 11/9000000 not confirmed | server 79 reference | 2040-03-01: ggg"),
        "{}",
        grade_lines[0]
    );
    assert_eq!(grade_lines[6], "(+2 more; grades stu-a)");
    assert!(!parts[5].contains("r-other"));
    assert!(
        parts[5]
            .lines()
            .nth(1)
            .unwrap()
            .starts_with("- r-00 (class): ttt")
    );
    assert!(
        parts[5]
            .lines()
            .last()
            .unwrap()
            .ends_with(" more; ont search reminder)"),
        "{}",
        parts[5]
    );
    assert!(
        parts[6]
            .lines()
            .nth(1)
            .unwrap()
            .starts_with("- 2040-02-04 prepared: ppp")
    );
    let shown_counsel = parts[6].lines().filter(|l| l.starts_with("- ")).count();
    assert_eq!(
        parts[6].lines().last().unwrap(),
        format!("(+{} more; ont search counseling)", 4 - shown_counsel)
    );
    assert!(
        parts[7]
            .lines()
            .nth(1)
            .unwrap()
            .starts_with("- 2040-02-05|6 open schedule parent: ask 6 qqq"),
        "{}",
        parts[7]
    );
    assert!(
        parts[7]
            .lines()
            .last()
            .unwrap()
            .ends_with(" more; inquiry list --student stu-a)"),
        "{}",
        parts[7]
    );
    for n in 1..=stage.calls() - 1 {
        let (argv, _) = stage.call(n);
        assert!(argv == "get" || argv == "search", "{argv}");
    }
    let (argv, request) = stage.call(9);
    assert_eq!(argv, "fn\nsql_student_grades");
    assert_eq!(request, json!({"parameters": {"student": "stu-a"}}));
    assert_eq!(stage.calls(), 9);
}

fn brief_grades_keep_scores_when_the_label_is_cut() {
    let mut stage = Stage::new();
    stage.answer(student("stu-a", json!({})));
    for ty in [
        "textbook_binding",
        "observation",
        "lesson_note",
        "reminder",
        "counseling",
        "inquiry",
    ] {
        stage.answer(found(ty, &[], None));
    }
    // Six lines covering all four grade states with 10-digit keys, 3-digit
    // scores and 200-byte labels, then a seventh row that is not printed.
    let states = [
        "final",
        "written_pending",
        "no_written",
        "not_confirmed",
        "server_only",
        "final",
        "not_confirmed",
    ];
    let rows: Vec<Value> = states
        .iter()
        .enumerate()
        .map(|(i, state)| {
            let mut row = grade_row(
                "1234567890",
                &format!("{}", 9_876_543_210_u64 - i as u64),
                state,
                &"L".repeat(200),
            );
            row["server_score"] = json!("100");
            if *state == "final" {
                row["final_score"] = json!("100");
            }
            row
        })
        .collect();
    stage.answer(grades_answer(&rows));
    let out = stage.run(&["brief", "stu-a"]);
    assert_eq!(out.code, 0, "{}", out.stderr);
    let (_, rest) = out.stdout.split_once("## grades (6 first)\n").unwrap();
    let section = rest.split("\n\n").next().unwrap();
    let lines: Vec<&str> = section.lines().collect();
    assert_eq!(lines.len(), 7, "{section}");
    assert_eq!(lines[6], "(+1 more; grades stu-a)");
    // The section with its separator and heading fits its 800 bytes.
    // (the section here lacks the newline its last line ends with)
    assert!("\n## grades (6 first)\n".len() + section.len() < 800);
    for (line, state) in lines[..6].iter().zip(states.iter()) {
        assert!(line.len() < 120, "{line}");
        // The scores and the state stay whole; the label is what is cut.
        let (prefix, label) = line
            .split_once(" 2040-03-01: ")
            .unwrap_or_else(|| panic!("{line}"));
        assert!(label.starts_with("LLL") && label.contains("… (+"), "{line}");
        match *state {
            "final" => assert!(
                prefix.contains(" final 100 teacher_confirmed | server 100 reference |"),
                "{line}"
            ),
            "written_pending" => assert!(
                prefix.contains(" 서술형 채점 대기 | server 100 reference |"),
                "{line}"
            ),
            "no_written" => assert!(
                prefix.contains("/9876543") && prefix.contains(" server 100 no_written |"),
                "{line}"
            ),
            _ => assert!(
                prefix.contains(" not confirmed | server 100 reference |"),
                "{line}"
            ),
        }
    }
    assert!(lines[0].starts_with("- 1234567890/9876543210 final 100 teacher_confirmed"));
}

fn brief_counts_omitted_rows_with_read_on_hints() {
    let mut stage = Stage::new();
    stage.answer(student("stu-a", json!({"memory_as_of": "2040-01-20"})));
    stage.answer(found("textbook_binding", &[], None));
    // Short entries that all fit well inside byte budgets: previously silently
    // dropped beyond 12 observations, 3 notes, and 2 counselings.
    let observations: Vec<(String, Value)> = (1..=15)
        .map(|i| {
            let at = format!("2040-01-{i:02}T09:00:00Z");
            (
                format!("stu-a|clinic|2040-01-{i:02}|{at}"),
                json!({"kind": "clinic", "lesson_date": format!("2040-01-{i:02}"), "observed_at": at, "summary": format!("obs {i}")}),
            )
        })
        .collect();
    stage.answer(found("observation", &observations, None));
    let notes: Vec<(String, Value)> = (1..=5)
        .map(|i| {
            (
                format!("stu-a|2040-01-{i:02}"),
                json!({"lesson_date": format!("2040-01-{i:02}"), "provenance": "teacher_confirmed", "text": format!("note {i}")}),
            )
        })
        .collect();
    stage.answer(found("lesson_note", &notes, None));
    stage.answer(found("reminder", &[], None));
    let counselings: Vec<(String, Value)> = (1..=4)
        .map(|i| {
            (
                format!("stu-a|2040-02-{i:02}"),
                json!({"date": format!("2040-02-{i:02}"), "status": "held", "purpose": format!("call {i}")}),
            )
        })
        .collect();
    stage.answer(found("counseling", &counselings, None));
    stage.answer(found("inquiry", &[], None));
    let grades: Vec<Value> = (0..200)
        .map(|i| grade_row("11", &format!("{}", 9_000_000 + i), "final", "Short"))
        .collect();
    stage.answer(grades_answer(&grades));
    // sql_student_grades returned 200 rows: brief searches assessment_grade for the true count.
    let all_grades: Vec<(String, Value)> = (0..205)
        .map(|i| (format!("stu-a|11|{}", 9_000_000 + i), json!({})))
        .collect();
    stage.answer(found("assessment_grade", &all_grades, None));

    let out = stage.run(&["brief", "stu-a"]);
    assert_eq!(out.code, 0, "{}", out.stderr);
    let parts: Vec<&str> = out.stdout.split("\n\n").collect();
    assert_eq!(parts.len(), 8, "{}", out.stdout);
    assert_eq!(parts[2].lines().filter(|l| l.starts_with("- ")).count(), 12);
    assert_eq!(
        parts[2].lines().last().unwrap(),
        "(+3 more; ont search observation)"
    );
    assert_eq!(parts[3].lines().filter(|l| l.starts_with("- ")).count(), 3);
    assert_eq!(
        parts[3].lines().last().unwrap(),
        "(+2 more; ont search lesson_note)"
    );
    assert_eq!(parts[4].lines().filter(|l| l.starts_with("- ")).count(), 6);
    assert_eq!(
        parts[4].lines().last().unwrap(),
        "(+199 more; grades stu-a; ont search assessment_grade)"
    );
    assert_eq!(parts[6].lines().filter(|l| l.starts_with("- ")).count(), 2);
    assert_eq!(
        parts[6].lines().last().unwrap(),
        "(+2 more; ont search counseling)"
    );
}

fn grades_reports_omitted_count_when_sql_limit_reached() {
    let mut stage = Stage::new();
    let rows: Vec<Value> = (0..200)
        .map(|i| grade_row("11", &format!("{}", 9_000_000 + i), "final", "Short"))
        .collect();
    stage.answer(grades_answer(&rows));
    stage.answer(student("stu-a", json!({})));
    let all_grades: Vec<(String, Value)> = (0..205)
        .map(|i| (format!("stu-a|11|{}", 9_000_000 + i), json!({})))
        .collect();
    stage.answer(found("assessment_grade", &all_grades, None));
    let out = stage.run(&["grades", "stu-a"]);
    assert_eq!(out.code, 0, "{}", out.stderr);
    assert_eq!(out.stdout.lines().count(), 200);
    for line in out.stdout.lines() {
        let _: Value = serde_json::from_str(line).unwrap();
    }
    assert_eq!(out.stderr.trim(), "(+5 more; ont search assessment_grade)");
    assert_eq!(stage.calls(), 3);

    // Under 200 rows: no extra search and empty stderr.
    stage.answer(grades_answer(&rows[..5]));
    stage.answer(student("stu-a", json!({})));
    let out = stage.run(&["grades", "stu-a"]);
    assert_eq!(out.code, 0, "{}", out.stderr);
    assert_eq!(out.stdout.lines().count(), 5);
    assert_eq!(out.stderr, "");
    assert_eq!(stage.calls(), 5);
}

fn class_start_summarizes_slot_within_3kb() {
    let mut stage = Stage::new();
    // Validation errors stop before any engine call.
    assert_eq!(stage.run(&["class-start"]).error()["code"], "usage");
    assert_eq!(
        stage.run(&["class-start", "2040-03-26"]).error()["code"],
        "usage"
    );
    assert_eq!(
        stage.run(&["class-start", "2040-13-01", "stu-a"]).error()["code"],
        "invalid_input"
    );
    assert_eq!(
        stage.run(&["class-start", "2040-03-26", "Bad!"]).error()["code"],
        "invalid_input"
    );
    assert_eq!(
        stage.run(&["class-start", "2040-03-26", "--slot"]).error()["code"],
        "usage"
    );
    assert_eq!(stage.calls(), 0);

    // 6 students in one class slot: reminders fetched once at start, then 7
    // calls per student (get student, bindings, observations, notes, counselings,
    // inquiries, sql_student_grades).
    let mut reminders = vec![(
        "R-CLS-1".to_owned(),
        json!({"text": "Check monthly exam sheets", "due": "2040-03-30", "status": "open"}),
    )];
    for i in 1..=6 {
        reminders.push((
            format!("R-S{i}-1"),
            json!({"student": id("student", &format!("stu-{i:02}")), "text": format!("Bring sheet {i}"), "status": "open"}),
        ));
    }
    stage.answer(found("reminder", &reminders, None));

    for i in 1..=6 {
        let slug = format!("stu-{i:02}");
        if i == 6 {
            // Student 6 has missing facts: no memory_as_of, no binding, no hw.
            stage.answer(student(&slug, json!({"class_slot": "slot-2"})));
            stage.answer(found("textbook_binding", &[], None));
            stage.answer(found("observation", &[], None));
            stage.answer(found("lesson_note", &[], None));
            stage.answer(found("counseling", &[], None));
            stage.answer(found("inquiry", &[], None));
            stage.answer(grades_answer(&[]));
        } else {
            stage.answer(student(
                &slug,
                json!({"class_slot": "slot-2", "memory_as_of": "2040-03-23"}),
            ));
            stage.answer(found(
                "textbook_binding",
                &[(
                    format!("{slug}|100{i}"),
                    json!({"book_no": format!("100{i}"), "book_label": "Invented Book", "status": "active"}),
                )],
                None,
            ));
            stage.answer(found(
                "observation",
                &[
                    (
                        format!("{slug}|dailyrecord|2040-03-23|2040-03-23T01:00:00Z"),
                        json!({"kind": "dailyrecord", "lesson_date": "2040-03-23", "observed_at": "2040-03-23T01:00:00Z", "summary": format!("Homework: workbook 100{i} p.10-14; att=Y")}),
                    ),
                    (
                        format!("{slug}|prestudy|2040-03-26|2040-03-26T02:00:00Z"),
                        json!({"kind": "prestudy", "lesson_date": "2040-03-26", "observed_at": "2040-03-26T02:00:00Z", "summary": "Watched 3/3"}),
                    ),
                ],
                None,
            ));
            stage.answer(found(
                "lesson_note",
                &[(
                    format!("{slug}|2040-03-23"),
                    json!({"lesson_date": "2040-03-23", "provenance": "teacher_confirmed", "text": "Good pace."}),
                )],
                None,
            ));
            stage.answer(found(
                "counseling",
                &[(
                    format!("{slug}|2040-03-20"),
                    json!({"date": "2040-03-20", "status": "held", "purpose": "Check-in"}),
                )],
                None,
            ));
            stage.answer(found(
                "inquiry",
                &[(
                    format!("{slug}|2040-03-18|1"),
                    json!({"received_on": "2040-03-18", "state": "open", "topic": "schedule", "asker_role": "parent", "summary": "Move class"}),
                )],
                None,
            ));
            stage.answer(grades_answer(&[
                grade_row("11", &format!("90000{i}1"), "written_pending", "Test A"),
                grade_row("11", &format!("90000{i}2"), "server_only", "Test B"),
            ]));
        }
    }

    let out = stage.run(&[
        "class-start",
        "2040-03-26",
        "stu-01",
        "stu-02",
        "stu-03",
        "stu-04",
        "stu-05",
        "stu-06",
    ]);
    assert_eq!(out.code, 0, "{}", out.stderr);
    assert!(
        out.stdout.len() <= 3000,
        "{} bytes\n{}",
        out.stdout.len(),
        out.stdout
    );
    assert!(
        out.stdout
            .starts_with("## class-start 2040-03-26 (6 students)\n")
    );
    assert_eq!(out.stdout.matches("## class reminders").count(), 1);
    assert!(
        out.stdout
            .contains("- R-CLS-1 due 2040-03-30: Check monthly exam sheets")
    );
    for i in 1..=6 {
        assert!(
            out.stdout.contains(&format!("### stu-{i:02} (slot-2,")),
            "{}",
            out.stdout
        );
    }
    assert!(
        out.stdout
            .contains("hw: [2040-03-23 dailyrecord] Homework: workbook 1001 p.10-14")
    );
    assert!(out.stdout.contains("written_grading=1"));
    assert!(out.stdout.contains("1 rem (R-S1-1)"));
    assert!(out.stdout.contains("1 inq (2040-03-18|1 open)"));
    assert!(out.stdout.contains("1 counsel (2040-03-20 held)"));
    assert!(out.stdout.contains("1 grades not confirmed"));
    // Student 6 missing facts explicitly reported under unknown.
    let s6 = out.stdout.split("### stu-06").nth(1).unwrap();
    assert!(s6.contains("hw: unknown"), "{s6}");
    assert!(s6.contains("no day-close"), "{s6}");
    assert!(s6.contains("no active binding"), "{s6}");
    assert!(s6.contains("no prior hw"), "{s6}");
    assert_eq!(stage.calls(), 1 + 6 * 7);
}

fn class_start_resolves_slot_handles_v4_and_overflow() {
    // --slot resolves students in sorted slug order and handles v4/v3 stores.
    let mut stage = Stage::new();
    stage.answer(found(
        "student",
        &[
            (
                "stu-b".to_owned(),
                json!({"status": "active", "class_slot": "slot-1"}),
            ),
            (
                "stu-c".to_owned(),
                json!({"status": "active", "class_slot": "slot-2"}),
            ),
            (
                "stu-a".to_owned(),
                json!({"status": "onboarding", "class_slot": "slot-1"}),
            ),
        ],
        None,
    ));
    stage.answer(found("reminder", &[], None));
    for slug in ["stu-a", "stu-b"] {
        stage.answer(student(slug, json!({"class_slot": "slot-1"})));
        stage.answer(found("textbook_binding", &[], None));
        stage.answer(found("observation", &[], None));
        stage.answer(found("lesson_note", &[], None));
        stage.answer(found("counseling", &[], None));
        stage.answer(unavailable());
        stage.answer(json!({"status": "refused", "code": "unknown_function", "field": "/name", "message": "v4"}));
    }
    let out = stage.run(&["class-start", "2040-03-26", "--slot", "slot-1"]);
    assert_eq!(out.code, 0, "{}", out.stderr);
    assert!(out.stdout.len() <= 3000);
    let pos_a = out.stdout.find("### stu-a").unwrap();
    let pos_b = out.stdout.find("### stu-b").unwrap();
    assert!(pos_a < pos_b, "{}", out.stdout);
    assert!(!out.stdout.contains("stu-c"));
    assert!(out.stdout.contains("grades unavailable (v4)"));

    // Overflow with 18 students stays within 3000 B and says how many were left out.
    let mut stage = Stage::new();
    stage.answer(found("reminder", &[], None));
    let slugs: Vec<String> = (1..=18).map(|i| format!("stu-{i:02}")).collect();
    for slug in &slugs {
        stage.answer(student(slug, json!({"class_slot": "slot-big"})));
        stage.answer(found("textbook_binding", &[], None));
        stage.answer(found("observation", &[], None));
        stage.answer(found("lesson_note", &[], None));
        stage.answer(found("counseling", &[], None));
        stage.answer(found("inquiry", &[], None));
        stage.answer(grades_answer(&[]));
    }
    let mut argv = vec!["class-start", "2040-03-26"];
    argv.extend(slugs.iter().map(String::as_str));
    let out = stage.run(&argv);
    assert_eq!(out.code, 0, "{}", out.stderr);
    assert!(out.stdout.len() <= 3000, "{}", out.stdout.len());
    let shown = out
        .stdout
        .lines()
        .filter(|l| l.starts_with("### stu-"))
        .count();
    assert!(shown < 18, "{}", out.stdout);
    assert_eq!(
        out.stdout.lines().last().unwrap(),
        format!(
            "(+{} more; brief <slug> or class-start 2040-03-26 <slugs>)",
            18 - shown
        )
    );
}

fn class_start_hw_keeps_multiline_and_multiple_items_and_markers() {
    let mut stage = Stage::new();
    stage.answer(found("reminder", &[], None));
    let cases = [
        (
            "stu-01",
            "숙제:\n- 2040-03-26까지\n- 교재A 1-2 풀이",
            "[2040-03-23 dailyrecord] 숙제: - 2040-03-26까지 - 교재A 1-2 풀이",
        ),
        (
            "stu-02",
            "진도 1-2; 숙제: 교재A 10-14; 교재B 3-5",
            "[2040-03-23 dailyrecord] 숙제: 교재A 10-14; 교재B 3-5",
        ),
        (
            "stu-03",
            "지난 숙제 완료; 새 숙제: 교재B 3-5",
            "[2040-03-23 dailyrecord] 새 숙제: 교재B 3-5",
        ),
        (
            "stu-04",
            "[homework]\n- 2040-03-26까지\n- book A\n- book B",
            "[2040-03-23 dailyrecord] [homework] - 2040-03-26까지 - book A - book B",
        ),
        (
            "stu-05",
            "Homework: workbook 1001 p.10-14; workbook 1002 p.3-5; workbook 1003 p.1-9; workbook 1004 p.10-20; workbook 1005 p.21-30; workbook 1006 p.31-40; workbook 1007 p.41-50; workbook 1008 p.51-60",
            "… (+",
        ),
    ];
    for (slug, summary, _) in cases {
        stage.answer(student(
            slug,
            json!({"class_slot": "slot-1", "memory_as_of": "2040-03-23"}),
        ));
        stage.answer(found(
            "textbook_binding",
            &[(
                format!("{slug}|1001"),
                json!({"book_no": "1001", "book_label": "Invented Book", "status": "active"}),
            )],
            None,
        ));
        stage.answer(found(
            "observation",
            &[(
                format!("{slug}|dailyrecord|2040-03-23|2040-03-23T01:00:00Z"),
                json!({"kind": "dailyrecord", "lesson_date": "2040-03-23", "observed_at": "2040-03-23T01:00:00Z", "summary": summary}),
            )],
            None,
        ));
        stage.answer(found("lesson_note", &[], None));
        stage.answer(found("counseling", &[], None));
        stage.answer(found("inquiry", &[], None));
        stage.answer(grades_answer(&[]));
    }
    let out = stage.run(&[
        "class-start",
        "2040-03-26",
        "stu-01",
        "stu-02",
        "stu-03",
        "stu-04",
        "stu-05",
    ]);
    assert_eq!(out.code, 0, "{}", out.stderr);
    assert!(out.stdout.len() <= 3000, "{}", out.stdout.len());
    for (slug, _, expected) in cases {
        let block = out
            .stdout
            .split(&format!("### {slug}"))
            .nth(1)
            .unwrap()
            .split("\n### ")
            .next()
            .unwrap();
        let hw_line = block.lines().find(|l| l.starts_with("hw: ")).unwrap();
        assert!(hw_line.contains(expected), "{slug}: {hw_line}");
        assert!(!block.contains("no prior hw"), "{slug}: {block}");
    }
    // stu-05 is long enough to be cut by the line bound with its byte count marker.
    let s5 = out.stdout.split("### stu-05").nth(1).unwrap();
    let s5_hw = s5.lines().find(|l| l.starts_with("hw: ")).unwrap();
    assert!(s5_hw.ends_with(" bytes)"), "{s5_hw}");
}

fn class_start_hw_picks_latest_lesson_date_and_reports_unknown_without_hw() {
    let mut stage = Stage::new();
    stage.answer(found("reminder", &[], None));

    // stu-01: 03-16 was re-observed on 03-24 (newer observed_at), while 03-23
    // was observed on 03-23 (twice: 01:00 and 05:00). Must pick 03-23 05:00.
    stage.answer(student(
        "stu-01",
        json!({"class_slot": "slot-1", "memory_as_of": "2040-03-23"}),
    ));
    stage.answer(found("textbook_binding", &[], None));
    stage.answer(found(
        "observation",
        &[
            (
                "stu-01|dailyrecord|2040-03-16|2040-03-24T01:00:00Z".to_owned(),
                json!({"kind": "dailyrecord", "lesson_date": "2040-03-16", "observed_at": "2040-03-24T01:00:00Z", "summary": "Homework: old 03-16"}),
            ),
            (
                "stu-01|dailyrecord|2040-03-23|2040-03-23T01:00:00Z".to_owned(),
                json!({"kind": "dailyrecord", "lesson_date": "2040-03-23", "observed_at": "2040-03-23T01:00:00Z", "summary": "Homework: draft 03-23"}),
            ),
            (
                "stu-01|dailyrecord|2040-03-23|2040-03-23T05:00:00Z".to_owned(),
                json!({"kind": "dailyrecord", "lesson_date": "2040-03-23", "observed_at": "2040-03-23T05:00:00Z", "summary": "Homework: final 03-23"}),
            ),
        ],
        None,
    ));
    stage.answer(found("lesson_note", &[], None));
    stage.answer(found(
        "counseling",
        &[
            (
                "stu-01|2040-03-20".to_owned(),
                json!({"date": "2040-03-20", "status": "held", "purpose": "Second"}),
            ),
            (
                "stu-01|2040-03-10".to_owned(),
                json!({"date": "2040-03-10", "status": "prepared", "purpose": "First"}),
            ),
        ],
        None,
    ));
    stage.answer(found("inquiry", &[], None));
    stage.answer(grades_answer(&[]));

    // stu-02: 03-23 dailyrecord is UNAVAILABLE; older 03-16 dailyrecord holds hw.
    stage.answer(student(
        "stu-02",
        json!({"class_slot": "slot-1", "memory_as_of": "2040-03-23"}),
    ));
    stage.answer(found("textbook_binding", &[], None));
    stage.answer(found(
        "observation",
        &[
            (
                "stu-02|dailyrecord|2040-03-23|2040-03-23T09:00:00Z".to_owned(),
                json!({"kind": "dailyrecord", "lesson_date": "2040-03-23", "observed_at": "2040-03-23T09:00:00Z", "summary": "UNAVAILABLE no_data req-1"}),
            ),
            (
                "stu-02|dailyrecord|2040-03-16|2040-03-16T09:00:00Z".to_owned(),
                json!({"kind": "dailyrecord", "lesson_date": "2040-03-16", "observed_at": "2040-03-16T09:00:00Z", "summary": "숙제: 교재A 1-4"}),
            ),
        ],
        None,
    ));
    stage.answer(found("lesson_note", &[], None));
    stage.answer(found("counseling", &[], None));
    stage.answer(found("inquiry", &[], None));
    stage.answer(grades_answer(&[]));

    // stu-03: only non-homework summary, UNAVAILABLE, and non-homework note.
    // Must report hw: unknown and no prior hw.
    stage.answer(student(
        "stu-03",
        json!({"class_slot": "slot-1", "memory_as_of": "2040-03-23"}),
    ));
    stage.answer(found("textbook_binding", &[], None));
    stage.answer(found(
        "observation",
        &[(
            "stu-03|dailyrecord|2040-03-23|2040-03-23T09:00:00Z".to_owned(),
            json!({"kind": "dailyrecord", "lesson_date": "2040-03-23", "observed_at": "2040-03-23T09:00:00Z", "summary": "UNAVAILABLE no_data req-2"}),
        )],
        None,
    ));
    stage.answer(found(
        "lesson_note",
        &[(
            "stu-03|2040-03-23".to_owned(),
            json!({"lesson_date": "2040-03-23", "provenance": "teacher_confirmed", "text": "Good pace."}),
        )],
        None,
    ));
    stage.answer(found("counseling", &[], None));
    stage.answer(found("inquiry", &[], None));
    stage.answer(grades_answer(&[]));

    // stu-04: only previous-homework status ("지난 숙제 완료; 진도 1-2"), no new hw.
    stage.answer(student(
        "stu-04",
        json!({"class_slot": "slot-1", "memory_as_of": "2040-03-23"}),
    ));
    stage.answer(found("textbook_binding", &[], None));
    stage.answer(found(
        "observation",
        &[(
            "stu-04|dailyrecord|2040-03-23|2040-03-23T09:00:00Z".to_owned(),
            json!({"kind": "dailyrecord", "lesson_date": "2040-03-23", "observed_at": "2040-03-23T09:00:00Z", "summary": "지난 숙제 완료; 진도 1-2"}),
        )],
        None,
    ));
    stage.answer(found("lesson_note", &[], None));
    stage.answer(found("counseling", &[], None));
    stage.answer(found("inquiry", &[], None));
    stage.answer(grades_answer(&[]));

    let out = stage.run(&[
        "class-start",
        "2040-03-26",
        "stu-01",
        "stu-02",
        "stu-03",
        "stu-04",
    ]);
    assert_eq!(out.code, 0, "{}", out.stderr);
    let block = |slug: &str| {
        out.stdout
            .split(&format!("### {slug}"))
            .nth(1)
            .unwrap()
            .split("\n### ")
            .next()
            .unwrap()
    };
    let s1 = block("stu-01");
    assert!(
        s1.contains("hw: [2040-03-23 dailyrecord] Homework: final 03-23"),
        "{s1}"
    );
    assert!(s1.contains("2 counsel (2040-03-20 held +1 more)"), "{s1}");
    let s2 = block("stu-02");
    assert!(
        s2.contains("hw: [2040-03-16 dailyrecord] 숙제: 교재A 1-4"),
        "{s2}"
    );
    let s3 = block("stu-03");
    assert!(s3.contains("hw: unknown\n"), "{s3}");
    assert!(s3.contains("no prior hw"), "{s3}");
    assert!(!s3.contains("UNAVAILABLE"), "{s3}");
    assert!(!s3.contains("Good pace"), "{s3}");
    let s4 = block("stu-04");
    assert!(s4.contains("hw: unknown\n"), "{s4}");
    assert!(s4.contains("no prior hw"), "{s4}");
}

fn class_start_and_due_report_grade_sql_cap_overflow() {
    let rows: Vec<Value> = (0..200)
        .map(|i| grade_row("11", &format!("{}", 9_000_000 + i), "final", "Short"))
        .collect();
    let all_grades: Vec<(String, Value)> = (0..205)
        .map(|i| (format!("stu-a|11|{}", 9_000_000 + i), json!({})))
        .collect();

    // class-start notes the overflow past the 200-row cap under unknown.
    let mut stage = Stage::new();
    stage.answer(found("reminder", &[], None));
    stage.answer(student(
        "stu-a",
        json!({"class_slot": "slot-1", "memory_as_of": "2040-03-23"}),
    ));
    stage.answer(found("textbook_binding", &[], None));
    stage.answer(found("observation", &[], None));
    stage.answer(found("lesson_note", &[], None));
    stage.answer(found("counseling", &[], None));
    stage.answer(found("inquiry", &[], None));
    stage.answer(grades_answer(&rows));
    stage.answer(found("assessment_grade", &all_grades, None));
    let out = stage.run(&["class-start", "2040-03-26", "stu-a"]);
    assert_eq!(out.code, 0, "{}", out.stderr);
    assert!(
        out.stdout
            .contains("+5 more grades past 200 cap (ont search assessment_grade)"),
        "{}",
        out.stdout
    );

    // due prints the overflow marker to stderr while keeping stdout valid JSON.
    let mut stage = Stage::new();
    stage.answer(student("stu-a", json!({"memory_as_of": "2040-03-23"})));
    stage.answer(found("observation", &[], None));
    stage.answer(found("textbook_binding", &[], None));
    stage.answer(found("reminder", &[], None));
    stage.answer(grades_answer(&rows));
    stage.answer(found("assessment_grade", &all_grades, None));
    let out = stage.run(&["due", "stu-a", "2040-03-26"]);
    assert_eq!(out.code, 0, "{}", out.stderr);
    assert_eq!(out.json()["student"], "stu-a");
    assert_eq!(out.stderr.trim(), "(+5 more; ont search assessment_grade)");
}

fn brief_of_nothing_says_none() {
    let mut stage = Stage::new();
    stage.answer(unavailable());
    let out = stage.run(&["brief", "stu-a"]);
    assert_eq!(out.code, 2);
    assert_eq!(out.error()["code"], "student_missing");
    stage.answer(student("stu-a", json!({})));
    for ty in [
        "textbook_binding",
        "observation",
        "lesson_note",
        "reminder",
        "counseling",
        "inquiry",
    ] {
        stage.answer(found(ty, &[], None));
    }
    stage.answer(grades_answer(&[]));
    let out = stage.run(&["brief", "stu-a"]);
    assert_eq!(out.code, 0, "{}", out.stderr);
    assert_eq!(out.stdout.lines().filter(|l| *l == "none").count(), 7);
    assert!(out.stdout.contains("memory_as_of: none"));
}

fn show_prints_one_object() {
    let mut stage = Stage::new();
    let key = format!("stu-a|clinic|2040-01-02|{AT}");
    stage.answer(object("observation", &key, "act-rq-o#1", json!({"student": id("student", "stu-a"), "kind": "clinic", "summary": "line one\nline two"})));
    let out = stage.run(&["show", "observation", &key]);
    assert_eq!(out.code, 0, "{}", out.stderr);
    assert!(
        out.stdout
            .starts_with(&format!("observation {key}\nhead: act-rq-o#1\n"))
    );
    assert!(out.stdout.contains("student: stu-a\n"));
    assert!(out.stdout.contains("summary: line one\nline two\n"));
    stage.answer(unavailable());
    let out = stage.run(&["show", "student", "stu-q"]);
    assert_eq!(out.error()["code"], "student_missing");
}

fn due_names_the_missing_kinds_and_exact_keys() {
    let mut stage = Stage::new();
    stage.answer(student("stu-a", json!({"memory_as_of": "2040-01-01"})));
    stage.answer(found(
        "observation",
        &[
            (
                "k1".to_owned(),
                json!({"kind": "prestudy_report", "observed_at": "2040-01-02T09:00:00Z"}),
            ),
            (
                "k2".to_owned(),
                json!({"kind": "dailytest", "observed_at": "2040-01-02T08:00:00Z"}),
            ),
        ],
        None,
    ));
    stage.answer(found("textbook_binding", &[
        ("stu-a|77".to_owned(), json!({"book_no": "77", "course_key": "CK-7", "book_label": "Invented Book, Part 2 (full)"})),
    ], None));
    stage.answer(found("reminder", &[], None));
    stage.answer(grades_answer(&[]));
    let out = stage.run(&["due", "stu-a", "2040-01-02"]);
    assert_eq!(out.code, 0, "{}", out.stderr);
    assert_eq!(
        out.json(),
        json!({
            "student": "stu-a",
            "lesson_date": "2040-01-02",
            "memory_as_of": "2040-01-01",
            "have": [{"kind": "dailytest", "observed_at": "2040-01-02T08:00:00Z"}, {"kind": "prestudy_report", "observed_at": "2040-01-02T09:00:00Z"}],
            "due": ["dailyrecord", "prestudy", "section_results", "clinic"],
            "bindings": [{"book_no": "77", "course_key": "CK-7", "book_label": "Invented Book, Part 2 (full)"}],
            "due_notices": [],
            "written_grading": [],
        })
    );
    let (argv, search) = stage.call(2);
    assert_eq!(argv, "search");
    assert_eq!(search["object_type"], "observation");
    assert_eq!(
        search["where"],
        json!({"all": [{"eq": ["student", id("student", "stu-a")]}, {"eq": ["lesson_date", "2040-01-02"]}]})
    );
}

fn due_emits_open_parent_notices_only() {
    let mut stage = Stage::new();
    stage.answer(student("stu-a", json!({"memory_as_of": "2040-01-01"})));
    stage.answer(found("observation", &[], None));
    stage.answer(found("textbook_binding", &[], None));
    stage.answer(found(
        "reminder",
        &[
            (
                "R-20400102-CLS".to_owned(),
                json!({
                    "status": "open",
                    "kind": "parent_notice",
                    "due": "2040-01-02",
                    "text": "Invented class notice due today.",
                }),
            ),
            (
                "R-20400102-STU".to_owned(),
                json!({
                    "student": id("student", "stu-a"),
                    "status": "open",
                    "kind": "parent_notice",
                    "due": "2040-01-09",
                    "lesson_date": "2040-01-02",
                    "text": "Invented student notice scheduled for today's lesson.",
                }),
            ),
            (
                "R-20400102-STAND".to_owned(),
                json!({
                    "status": "open",
                    "kind": "parent_notice",
                    "text": "Invented standing class notice without date.",
                }),
            ),
            (
                "R-20400109-FUT".to_owned(),
                json!({
                    "status": "open",
                    "kind": "parent_notice",
                    "due": "2040-01-09",
                    "lesson_date": "2040-01-07",
                    "text": "Invented future class notice.",
                }),
            ),
            (
                "R-20400102-OTHER".to_owned(),
                json!({
                    "student": id("student", "stu-b"),
                    "status": "open",
                    "kind": "parent_notice",
                    "due": "2040-01-02",
                    "text": "Another student's notice.",
                }),
            ),
            (
                "R-20400102-FU".to_owned(),
                json!({
                    "student": id("student", "stu-a"),
                    "status": "open",
                    "kind": "follow_up",
                    "due": "2040-01-02",
                    "text": "Internal follow up.",
                }),
            ),
            (
                "R-20400102-GW".to_owned(),
                json!({
                    "status": "open",
                    "kind": "grade_write",
                    "due": "2040-01-02",
                    "text": "Internal grade write.",
                }),
            ),
            (
                "R-20400102-DISC".to_owned(),
                json!({
                    "status": "open",
                    "kind": "discrepancy",
                    "due": "2040-01-02",
                    "text": "Internal discrepancy.",
                }),
            ),
            (
                "R-20400102-UNTYPED".to_owned(),
                json!({
                    "status": "open",
                    "due": "2040-01-02",
                    "text": "Legacy untyped reminder.",
                }),
            ),
        ],
        None,
    ));
    stage.answer(grades_answer(&[]));
    let out = stage.run(&["due", "stu-a", "2040-01-02"]);
    assert_eq!(out.code, 0, "{}", out.stderr);
    assert_eq!(
        out.json()["due_notices"],
        json!([
            {
                "id": "R-20400102-CLS",
                "scope": "class",
                "kind": "parent_notice",
                "due": "2040-01-02",
                "lesson_date": null,
                "text": "Invented class notice due today.",
            },
            {
                "id": "R-20400102-STAND",
                "scope": "class",
                "kind": "parent_notice",
                "due": null,
                "lesson_date": null,
                "text": "Invented standing class notice without date.",
            },
            {
                "id": "R-20400102-STU",
                "scope": "student",
                "kind": "parent_notice",
                "due": "2040-01-09",
                "lesson_date": "2040-01-02",
                "text": "Invented student notice scheduled for today's lesson.",
            },
        ])
    );
}

fn is_utc(text: &str) -> bool {
    text.len() == 20 && text.as_bytes()[10] == b'T' && text.ends_with('Z')
}

fn day_close_closes_each_student() {
    let mut stage = Stage::new();
    // stu-a: nothing read.
    stage.answer(student("stu-a", json!({})));
    stage.answer(found("observation", &[], None));
    stage.answer(unavailable());
    // stu-b: a note only; applied.
    stage.answer(student("stu-b", json!({"memory_as_of": "2040-01-01"})));
    stage.answer(found("observation", &[], None));
    stage.answer(object(
        "lesson_note",
        "stu-b|2040-01-02",
        "act-rq-n#0",
        json!({"text": "x"}),
    ));
    stage.answer(applied("applied"));
    // stu-c: already closed.
    stage.answer(student("stu-c", json!({"memory_as_of": "2040-01-02"})));
    stage.answer(found(
        "observation",
        &[("k".to_owned(), json!({"kind": "clinic"}))],
        None,
    ));
    stage.answer(unavailable());
    // stu-d: no student.
    stage.answer(unavailable());
    let out = stage.run(&[
        "day-close",
        "2040-01-02",
        "stu-a",
        "stu-b",
        "stu-c",
        "Bad!",
        "stu-d",
    ]);
    assert_eq!(out.code, 1, "{}", out.stderr);
    let lines: Vec<Value> = out
        .stdout
        .lines()
        .map(|l| serde_json::from_str(l).unwrap())
        .collect();
    assert_eq!(lines.len(), 5);
    assert_eq!(lines[0]["error"]["code"], "nothing_read");
    assert_eq!(
        lines[1],
        json!({"action": "close_lesson_day", "key": "stu-b", "outcome": "applied"})
    );
    assert_eq!(
        lines[2],
        json!({"action": "close_lesson_day", "key": "stu-c", "outcome": "already_applied"})
    );
    assert_eq!(lines[3]["error"]["code"], "invalid_input");
    assert_eq!(lines[4]["error"]["code"], "student_missing");
    let (_, apply) = stage.call(7);
    assert_eq!(apply["action_type"], "close_lesson_day");
    assert_eq!(apply["parameters"]["lesson_date"], "2040-01-02");
    assert!(
        is_utc(apply["parameters"]["updated_at"].as_str().unwrap()),
        "{apply}"
    );
    assert_eq!(stage.calls(), 11);
    let out = stage.run(&["day-close", "2040-13-02", "stu-a"]);
    assert_eq!(out.code, 1);
    assert_eq!(out.error()["code"], "invalid_input");
}

fn day_close_hash_leaves_out_the_clock() {
    let mut stage = Stage::new();
    let mut ids = Vec::new();
    for round in 0..2 {
        if round == 1 {
            std::thread::sleep(std::time::Duration::from_millis(1100));
        }
        stage.answer(student("stu-b", json!({"memory_as_of": "2040-01-01"})));
        stage.answer(found(
            "observation",
            &[("k".to_owned(), json!({"kind": "clinic"}))],
            None,
        ));
        stage.answer(unavailable());
        stage.answer(applied("applied"));
        let out = stage.run(&["day-close", "2040-01-02", "stu-b"]);
        assert_eq!(out.code, 0, "{}", out.stderr);
        let (_, apply) = stage.call(stage.calls());
        ids.push((
            apply["request_id"].clone(),
            apply["parameters"]["updated_at"].clone(),
        ));
    }
    assert_eq!(ids[0].0, ids[1].0);
    assert_ne!(ids[0].1, ids[1].1);
}

fn roster_prints_one_line_per_student() {
    let mut stage = Stage::new();
    stage.answer(found(
        "student",
        &[
            ("stu-b".to_owned(), json!({"status": "onboarding"})),
            (
                "stu-a".to_owned(),
                json!({"status": "active", "class_slot": "Slot One", "memory_as_of": "2040-01-02"}),
            ),
        ],
        None,
    ));
    let out = stage.run(&["roster"]);
    assert_eq!(
        out.stdout,
        "stu-a\tclass_slot=Slot One\tmemory_as_of=2040-01-02\nstu-b\tclass_slot=none\tmemory_as_of=-\n"
    );
    let (_, search) = stage.call(1);
    assert_eq!(
        search["where"],
        json!({"in": ["status", ["active", "onboarding"]]})
    );
}

fn reminders_bindings_and_counselings() {
    let mut stage = Stage::new();
    stage.answer(unavailable());
    stage.answer(applied("applied"));
    let out = stage.run(&[
        "remind",
        "open",
        "r-1",
        "--text",
        "bring the invented sheet",
        "--provenance",
        "planned",
    ]);
    assert_eq!(
        out.json(),
        json!({"action": "open_reminder", "key": "r-1", "outcome": "applied"})
    );
    let (_, apply) = stage.call(2);
    assert!(apply["parameters"].get("student").is_none());
    stage.answer(object(
        "reminder",
        "r-1",
        "act-rq-r#0",
        json!({"text": "x", "status": "closed"}),
    ));
    let out = stage.run(&["remind", "close", "r-1"]);
    assert_eq!(out.json()["outcome"], "already_applied");
    stage.answer(object(
        "textbook_binding",
        "stu-a|12",
        "act-rq-b#0",
        json!({"status": "retired"}),
    ));
    let out = stage.run(&["unbind", "stu-a", "12"]);
    assert_eq!(
        out.json(),
        json!({"action": "retire_binding", "key": "stu-a|12", "outcome": "already_applied"})
    );
    let form = stage.file("form.md", "# invented form\n");
    stage.answer(unavailable());
    stage.answer(applied("applied"));
    let out = stage.run(&[
        "counsel",
        "prepare",
        "stu-a",
        "2040-03-01",
        "--purpose",
        "invented purpose",
        "--form",
        &form,
        "--stored-at",
        "counsel/stu-a.md",
    ]);
    assert_eq!(out.json()["action"], "prepare_counseling");
    let (_, apply) = stage.call(6);
    assert_eq!(apply["parameters"]["form"], "# invented form\n");
    assert_eq!(apply["parameters"]["stored_at"], "counsel/stu-a.md");
    let result = stage.file("result.md", "invented result");
    stage.answer(object(
        "counseling",
        "stu-a|2040-03-01",
        "act-rq-c#0",
        json!({"status": "prepared"}),
    ));
    stage.answer(applied("applied"));
    let out = stage.run(&[
        "counsel",
        "result",
        "stu-a",
        "2040-03-01",
        "--result",
        &result,
    ]);
    assert_eq!(
        out.json(),
        json!({"action": "record_counseling", "key": "stu-a|2040-03-01", "outcome": "applied"})
    );
    let (_, apply) = stage.call(8);
    assert_eq!(
        apply["parameters"],
        json!({"counseling": id("counseling", "stu-a|2040-03-01"), "result": "invented result"})
    );
    stage.answer(object(
        "counseling",
        "stu-a|2040-03-01",
        "act-rq-c#1",
        json!({"status": "closed"}),
    ));
    let out = stage.run(&["counsel", "close", "stu-a", "2040-03-01"]);
    assert_eq!(out.json()["outcome"], "already_applied");
}

// ---------------------------------------------------------------- import

fn fixture(name: &str) -> String {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("tests/fixtures")
        .join(name)
        .display()
        .to_string()
}

/// Every file under a directory with its bytes, by relative path.
fn tree(root: &Path) -> BTreeMap<String, Vec<u8>> {
    fn walk(root: &Path, dir: &Path, out: &mut BTreeMap<String, Vec<u8>>) {
        for entry in fs::read_dir(dir).unwrap() {
            let path = entry.unwrap().path();
            if path.is_dir() {
                walk(root, &path, out);
            } else {
                let name = path.strip_prefix(root).unwrap().display().to_string();
                out.insert(name, fs::read(&path).unwrap());
            }
        }
    }
    let mut out = BTreeMap::new();
    walk(root, root, &mut out);
    out
}

fn parse_entries(report: &Value) -> Vec<(String, u64)> {
    report["parse"]
        .as_array()
        .unwrap()
        .iter()
        .map(|p| {
            (
                p["path"].as_str().unwrap().to_owned(),
                p["line"].as_u64().unwrap(),
            )
        })
        .collect()
}

/// What the fixture `import-class` holds that cannot be read, in the order
/// the import finds it.
fn class_parse() -> Vec<(String, u64)> {
    [
        ("students/stu-a/textbook-ledger.md", 11),
        ("students/stu-a/textbook-ledger.md", 18),
        ("students/stu-a/profile.md", 7),
        ("students/stu-a/progress-log.md", 22),
        ("students/REGISTRY.md", 14),
        ("students/REGISTRY.md", 15),
        ("students/stu-x", 0),
    ]
    .map(|(path, line)| (path.to_owned(), line))
    .to_vec()
}

fn import_dry_run_plans_every_write_and_calls_nothing() {
    let stage = Stage::new();
    let no_engine = stage.dir.join("no-engine");
    let dir = fixture("import-class");
    let out = stage.run_with(&no_engine, &["import", "--dry-run", &dir]);
    assert_eq!(out.code, 1, "{}", out.stderr);
    let report = out.json();
    assert_eq!(
        report["students"],
        json!({
            "stu-a": {"planned": {
                "register_student": 1, "set_surface": 1, "bind_textbook": 4,
                "retire_binding": 1, "open_reminder": 2, "close_reminder": 1,
                "write_lesson_note": 2, "close_lesson_day": 1,
            }, "staging_lines": 3},
            "stu-b": {"planned": {
                "register_student": 1, "open_reminder": 1,
                "write_lesson_note": 1, "close_lesson_day": 1,
            }, "staging_lines": 0},
            "stu-c": {"planned": {
                "register_student": 1, "bind_textbook": 1,
                "write_lesson_note": 1, "close_lesson_day": 1,
            }, "staging_lines": 0},
            "stu-d": {"planned": {"register_student": 1}, "staging_lines": 0},
            "stu-f": {"planned": {"register_student": 1}, "staging_lines": 0},
        })
    );
    assert_eq!(
        report["class_reminders"],
        json!({"planned": {"open_reminder": 2, "close_reminder": 1}})
    );
    assert_eq!(parse_entries(&report), class_parse());
    let reasons: Vec<&str> = report["parse"]
        .as_array()
        .unwrap()
        .iter()
        .map(|p| p["reason"].as_str().unwrap())
        .collect();
    assert!(reasons[4].contains("GRADUATED"), "{reasons:?}");
    assert!(
        reasons[5].contains("students/stu-f is missing"),
        "{reasons:?}"
    );
    assert!(reasons[6].contains("no row"), "{reasons:?}");
    // The same directory with the engine's help applies nothing either.
    assert_eq!(stage.calls(), 0);
    assert!(out.stderr.is_empty());
}

fn import_applies_every_form_and_a_second_run_changes_nothing() {
    let stage = Stage::fake();
    let dir = fixture("import-class");
    let out = stage.run(&["import", &dir]);
    assert_eq!(out.code, 1, "{}", out.stderr);
    let first = out.json();
    assert_eq!(
        first["students"],
        json!({
            "stu-a": {"created": 11, "already_applied": 0, "refused": 0, "staging_lines": 3},
            "stu-b": {"created": 4, "already_applied": 0, "refused": 0, "staging_lines": 0},
            "stu-c": {"created": 4, "already_applied": 0, "refused": 0, "staging_lines": 0},
            "stu-d": {"created": 1, "already_applied": 0, "refused": 0, "staging_lines": 0},
            "stu-f": {"created": 1, "already_applied": 0, "refused": 0, "staging_lines": 0},
        })
    );
    assert_eq!(
        first["class_reminders"],
        json!({"created": 2, "already_applied": 0, "refused": 0})
    );
    assert_eq!(parse_entries(&first), class_parse());

    // The student, with the status in lower case and the class slot.
    let a = stage.stored("student", "stu-a").unwrap();
    assert_eq!(a["status"], "active");
    assert_eq!(a["name"], "Invented Alpha");
    assert_eq!(a["student_id"], "1001");
    assert_eq!(a["class_slot"], "Slot One");
    assert_eq!(a["memory_as_of"], "2040-01-05");
    assert_eq!(
        a["surface"],
        "- Works on invented unit 3.\n  - nested remark\n- Prefers short drills."
    );
    assert_eq!(
        stage.stored("student", "stu-b").unwrap()["status"],
        "onboarding"
    );
    let d = stage.stored("student", "stu-d").unwrap();
    assert!(d.get("memory_as_of").is_none() && d.get("student_id").is_none());
    assert!(stage.stored("student", "stu-e").is_none());
    assert!(stage.stored("student", "stu-f").is_some());

    // The bindings: a label table beside the bindings table, two tags in one
    // cell, a candidate, a retired one, and a time that is not a UTC time.
    let b = |book: &str| {
        stage
            .stored("textbook_binding", &format!("stu-a|{book}"))
            .unwrap()
    };
    assert_eq!(
        b("1001"),
        json!({
            "student": id("student", "stu-a"), "book_no": "1001",
            "book_label": "Invented Book 1 (exact label, 2nd ed.)", "course_key": "CK-1B",
            "role": "main", "status": "active", "provenance": "teacher_confirmed",
            "observed_at": "2040-01-02T08:00:00Z",
        })
    );
    assert_eq!(b("1002")["status"], "candidate");
    assert!(b("1002").get("observed_at").is_none());
    assert_eq!(b("1003")["status"], "retired");
    assert_eq!(b("1003")["book_label"], "Invented Book 3");
    assert_eq!(b("1004")["status"], "active");
    assert!(b("1004").get("course_key").is_none());
    assert!(stage.stored("textbook_binding", "stu-a|1005").is_none());

    // The reminders: of the class and of a student, each form of id.
    let class = stage.stored("reminder", "R-20400101-CLASSA").unwrap();
    assert_eq!(
        class,
        json!({"text": "Bring the invented seating chart to the class.", "provenance": "local_state", "status": "open"})
    );
    let closed = stage.stored("reminder", "R-20400102-001").unwrap();
    assert_eq!(closed["status"], "closed");
    assert_eq!(closed["text"], "Reminder return the invented key.");
    assert!(closed.get("student").is_none());
    let sheet = stage.stored("reminder", "R-20400103-SHEET").unwrap();
    assert_eq!(sheet["provenance"], "teacher_confirmed");
    assert_eq!(sheet["student"], id("student", "stu-a"));
    assert_eq!(sheet["status"], "open");
    let card = stage.stored("reminder", "R-20400104-007").unwrap();
    assert_eq!(
        (card["status"].as_str(), card["provenance"].as_str()),
        (Some("closed"), Some("local_state"))
    );
    assert!(stage.stored("reminder", "r-bad-id").is_none());
    for never_read in ["R-20400199-TEMPLATE", "R-20400107-GONE", "R-20400108-STRAY"] {
        assert!(
            stage.stored("reminder", never_read).is_none(),
            "{never_read}"
        );
    }

    // The notes: sections word for word, two of one date joined by a blank
    // line, nested bullets and tags untouched, the other headings left out.
    let note = stage.stored("lesson_note", "stu-a|2040-01-02").unwrap();
    assert_eq!(
        note["text"],
        "## 2040-01-02 Lesson one\n\n- Reviewed [PRESTUDY @ 2040-01-02T09:00:00Z] the invented items\n  - nested: record rec-1 [DAILYTEST @ 2040-01-02T10:00:00Z] 8 of 10\n    - deeper prose, no tag\n- plain bullet\n\n## 2040-01-02\n\n- A second section of the same date."
    );
    assert_eq!(note["provenance"], "local_state");
    assert_eq!(
        stage.stored("lesson_note", "stu-a|2040-01-05").unwrap()["text"],
        "## 2040-01-05\n\n- A later lesson."
    );
    assert!(stage.stored("lesson_note", "stu-a|2040-13-45").is_none());
    assert_eq!(
        stage.stored("lesson_note", "stu-c|2040-01-04").unwrap()["text"],
        "## 2040-01-04 only the heading"
    );

    // A second run of the unchanged directory creates nothing and changes no
    // revision.
    let before = stage.store()["objects"].clone();
    let applied = stage.applied_actions().len();
    let out = stage.run(&["import", &dir]);
    assert_eq!(out.code, 1, "{}", out.stderr);
    let second = out.json();
    assert_eq!(
        second["students"],
        json!({
            "stu-a": {"created": 0, "already_applied": 11, "refused": 0, "staging_lines": 3},
            "stu-b": {"created": 0, "already_applied": 4, "refused": 0, "staging_lines": 0},
            "stu-c": {"created": 0, "already_applied": 4, "refused": 0, "staging_lines": 0},
            "stu-d": {"created": 0, "already_applied": 1, "refused": 0, "staging_lines": 0},
            "stu-f": {"created": 0, "already_applied": 1, "refused": 0, "staging_lines": 0},
        })
    );
    assert_eq!(
        second["class_reminders"],
        json!({"created": 0, "already_applied": 2, "refused": 0})
    );
    assert_eq!(stage.store()["objects"], before);
    assert_eq!(stage.applied_actions().len(), applied);
}

fn import_then_roster_and_brief_show_what_was_read() {
    let stage = Stage::fake();
    let out = stage.run(&["import", &fixture("import-class")]);
    assert_eq!(out.code, 1, "{}", out.stderr);
    let roster = stage.run(&["roster"]);
    assert_eq!(
        roster.stdout,
        "stu-a\tclass_slot=Slot One\tmemory_as_of=2040-01-05\n\
         stu-b\tclass_slot=Slot Two\tmemory_as_of=2040-01-03\n\
         stu-c\tclass_slot=Slot One\tmemory_as_of=2040-01-04\n\
         stu-d\tclass_slot=Slot Three\tmemory_as_of=-\n\
         stu-f\tclass_slot=Slot Two\tmemory_as_of=-\n"
    );
    let brief = stage.run(&["brief", "stu-a"]).stdout;
    assert!(
        brief.contains(
            "- book_no=1001 course_key=CK-1B label=Invented Book 1 (exact label, 2nd ed.)\n"
        ),
        "{brief}"
    );
    assert!(!brief.contains("book_no=1003"), "{brief}");
    assert!(
        brief.contains("- 2040-01-05 local_state: ## 2040-01-05  - A later lesson.\n"),
        "{brief}"
    );
    assert!(brief.contains("R-20400103-SHEET (student)"), "{brief}");
    assert!(brief.contains("R-20400101-CLASSA (class)"), "{brief}");
    assert!(!brief.contains("R-20400104-007"), "{brief}");
}

fn import_counts_a_refusal_and_goes_on() {
    let stage = Stage::fake();
    let long = "x".repeat(700);
    let profile = format!(
        "| ID | Status | Summary | Provenance | Updated At |\n|---|---|---|---|---|\n| R-20400201-LONG | OPEN | {long} | PLANNED | 2040-02-01 |\n| R-20400202-001 | OPEN | A short one. | PLANNED | 2040-02-01 |\n"
    );
    let dir = stage.workspace(&[
        (
            "students/REGISTRY.md",
            "| Slug | Student Name | studentId | courseId | membershipId | Status | Class Slot | Directory |\n|---|---|---|---|---|---|---|---|\n| stu-r | Invented Rho | 1 | 2 | 3 | active | Slot | students/stu-r |\n",
        ),
        ("students/stu-r/profile.md", &profile),
        ("students/stu-r/progress-log.md", "## 2040-02-01\n- lesson\n"),
    ]);
    let out = stage.run(&["import", &dir.display().to_string()]);
    assert_eq!(out.code, 1, "{}", out.stderr);
    let report = out.json();
    assert_eq!(
        report["students"]["stu-r"],
        json!({"created": 4, "already_applied": 0, "refused": 1, "staging_lines": 0})
    );
    assert_eq!(report["parse"], json!([]));
    let line: Value = serde_json::from_str(out.stderr.trim()).unwrap();
    assert_eq!(line["refused"]["code"], "invalid_parameter");
    assert_eq!(line["refused"]["owner"], "stu-r");
    assert!(!out.stderr.contains(&long));
    assert!(stage.stored("reminder", "R-20400201-LONG").is_none());
    assert!(stage.stored("reminder", "R-20400202-001").is_some());
    assert!(stage.stored("lesson_note", "stu-r|2040-02-01").is_some());
}

fn import_cuts_a_long_note_and_a_long_surface() {
    let stage = Stage::fake();
    let long_note = format!("## 2040-03-01\n{}\n", "가".repeat(3000));
    let long_surface = format!("## Current Surface\n- {}\n", "나".repeat(1000));
    let dir = stage.workspace(&[
        (
            "students/REGISTRY.md",
            "| Slug | Student Name | studentId | courseId | membershipId | Status | Class Slot | Directory |\n|---|---|---|---|---|---|---|---|\n| stu-l | Invented Lambda | 1 | 2 | 3 | active | Slot | students/stu-l |\n",
        ),
        ("students/stu-l/progress-log.md", &long_note),
        ("students/stu-l/CONTEXT.md", &long_surface),
    ]);
    let out = stage.run(&["import", &dir.display().to_string()]);
    assert_eq!(out.code, 0, "{}", out.stderr);
    let text = stage.stored("lesson_note", "stu-l|2040-03-01").unwrap()["text"]
        .as_str()
        .unwrap()
        .to_owned();
    assert!(text.len() <= 8000 && text.len() > 7990, "{}", text.len());
    assert!(text.ends_with("\n(cut)"));
    assert!(text.starts_with("## 2040-03-01\n가가"));
    let surface = stage.stored("student", "stu-l").unwrap()["surface"]
        .as_str()
        .unwrap()
        .to_owned();
    assert!(
        surface.len() <= 2000 && surface.len() > 1990,
        "{}",
        surface.len()
    );
    assert!(surface.starts_with("- 나나"));
}

fn import_leaves_the_directory_as_it_was() {
    let stage = Stage::fake();
    for name in ["import-class", "import-clean"] {
        let dir = fixture(name);
        let before = tree(Path::new(&dir));
        assert!(!before.is_empty());
        stage.run(&["import", &dir]);
        stage.run(&["import", &dir, "--dry-run"]);
        assert_eq!(tree(Path::new(&dir)), before, "{name}");
    }
}

fn import_without_an_engine_stops_with_engine_missing() {
    let stage = Stage::new();
    let out = stage.run_with(
        &stage.dir.join("no-engine"),
        &["import", &fixture("import-clean")],
    );
    assert_eq!(out.code, 3, "{}", out.stderr);
    assert_eq!(out.error()["code"], "engine_missing");
}

fn import_refuses_bad_arguments_and_a_directory_without_a_registry() {
    let stage = Stage::fake();
    let empty = stage.workspace(&[("students/stu-a/profile.md", "x")]);
    let empty = empty.display().to_string();
    let missing = stage.dir.join("not-there").display().to_string();
    let no_table = stage.workspace(&[("other/students/REGISTRY.md", "no table\n")]);
    let no_table = no_table.join("other").display().to_string();
    for (args, code) in [
        (vec!["import"], "usage"),
        (vec!["import", "a", "b"], "usage"),
        (vec!["import", "--bogus", "a"], "usage"),
        (vec!["import", "--dry-run", "--dry-run", "a"], "usage"),
        (vec!["import", empty.as_str()], "invalid_input"),
        (vec!["import", missing.as_str()], "invalid_input"),
        (vec!["import", no_table.as_str()], "invalid_input"),
    ] {
        let out = stage.run(&args);
        assert_eq!(out.code, 2, "{args:?} {}", out.stderr);
        assert_eq!(out.error()["code"], code, "{args:?}");
        assert!(out.stdout.is_empty());
    }
    assert_eq!(stage.applied_actions().len(), 0);
}

fn import_of_a_clean_directory_exits_zero_twice() {
    let stage = Stage::fake();
    let dir = fixture("import-clean");
    for (created, already) in [(4, 0), (0, 4)] {
        let out = stage.run(&["import", &dir]);
        assert_eq!(out.code, 0, "{}", out.stderr);
        assert_eq!(
            out.json(),
            json!({
                "students": {"stu-z": {"created": created, "already_applied": already, "refused": 0, "staging_lines": 0}},
                "class_reminders": {"created": 0, "already_applied": 0, "refused": 0},
                "parse": [],
            })
        );
    }
    let out = stage.run(&["import", &dir, "--dry-run"]);
    assert_eq!(out.code, 0, "{}", out.stderr);
    assert_eq!(out.json()["parse"], json!([]));
}

fn import_writes_only_the_close_for_a_reminder_closed_later() {
    let stage = Stage::fake();
    let header = "| ID | Status | Summary | Provenance | Updated At |\n|---|---|---|---|---|\n";
    let registry = "| Slug | Student Name | studentId | courseId | membershipId | Status | Class Slot | Directory |\n|---|---|---|---|---|---|---|---|\n| stu-q | Invented Qi | 1 | 2 | 3 | active | Slot | students/stu-q |\n";
    let open = format!("{header}| R-20400301-QQ | OPEN | Bring it. | PLANNED | 2040-03-01 |\n");
    let dir = stage.workspace(&[
        ("students/REGISTRY.md", registry),
        ("students/stu-q/profile.md", &open),
    ]);
    let arg = dir.display().to_string();
    assert_eq!(stage.run(&["import", &arg]).code, 0);
    let closed = open.replace("| OPEN |", "| CLOSED |");
    fs::write(dir.join("students/stu-q/profile.md"), &closed).unwrap();
    let before = stage.applied_actions().len();
    let out = stage.run(&["import", &arg]);
    assert_eq!(out.code, 0, "{}", out.stderr);
    assert_eq!(out.json()["students"]["stu-q"]["created"], 1);
    assert_eq!(out.json()["students"]["stu-q"]["already_applied"], 1);
    assert_eq!(stage.applied_actions()[before..], ["close_reminder"]);
    assert_eq!(
        stage.stored("reminder", "R-20400301-QQ").unwrap()["status"],
        "closed"
    );
    // Closed with the same values: neither write is made again.
    let out = stage.run(&["import", &arg]);
    assert_eq!(out.json()["students"]["stu-q"]["created"], 0);
    assert_eq!(stage.applied_actions().len(), before + 1);
    // The same id with other values after it was closed is written again.
    fs::write(
        dir.join("students/stu-q/profile.md"),
        closed.replace("Bring it.", "Bring it twice."),
    )
    .unwrap();
    let out = stage.run(&["import", &arg]);
    assert_eq!(out.json()["students"]["stu-q"]["created"], 1);
    assert_eq!(
        stage.applied_actions()[before + 1..],
        ["open_reminder", "close_reminder"]
    );
}

fn version_flag_prints_package_and_exits_zero() {
    let out = Command::new(BIN)
        .arg("--version")
        .env("EDU_ONT_BIN", "/nonexistent/ont")
        .env_remove("EDU_ACADEMY_SESSION")
        .output()
        .expect("execute edu-academy-memory");
    assert_eq!(out.status.code(), Some(0));
    assert!(out.stderr.is_empty(), "stderr must be empty for --version");
    assert_eq!(
        String::from_utf8(out.stdout).expect("UTF-8 stdout"),
        format!("edu-academy-memory {}\n", env!("CARGO_PKG_VERSION"))
    );
}

fn store_defaults_to_env_then_host_path() {
    let stage = Stage::fake();
    let seeded = stage.run(&[
        "student",
        "stu-a",
        "--name",
        "Invented Student",
        "--status",
        "active",
        "--class-slot",
        "slot-1",
    ]);
    assert_eq!(seeded.code, 0, "{}", seeded.stderr);

    let env_store = stage.dir.join("env-store");
    let flag_store = stage.dir.join("flag-store");
    let cases = [
        (
            None,
            vec!["roster"],
            "/var/lib/ontology-platform/academy".to_owned(),
        ),
        (
            Some(""),
            vec!["roster"],
            "/var/lib/ontology-platform/academy".to_owned(),
        ),
        (
            Some(env_store.to_str().unwrap()),
            vec!["roster"],
            env_store.display().to_string(),
        ),
        (
            Some(env_store.to_str().unwrap()),
            vec!["--store", flag_store.to_str().unwrap(), "roster"],
            flag_store.display().to_string(),
        ),
    ];
    for (env_val, args, expected_store) in cases {
        let before = stage.calls();
        let mut cmd = Command::new(BIN);
        cmd.args(&args)
            .env("EDU_ONT_BIN", &stage.engine)
            .env(MODE, &stage.dir)
            .env_remove("EDU_ACADEMY_SESSION");
        match env_val {
            Some(val) => {
                cmd.env("EDU_ACADEMY_STORE", val);
            }
            None => {
                cmd.env_remove("EDU_ACADEMY_STORE");
            }
        }
        let out = cmd.output().expect("execute edu-academy-memory");
        let stdout = String::from_utf8(out.stdout).unwrap();
        let stderr = String::from_utf8(out.stderr).unwrap();
        assert_eq!(out.status.code(), Some(0), "{stderr}");
        assert_eq!(stdout, "stu-a\tclass_slot=slot-1\tmemory_as_of=-\n");
        let n = before + 1;
        assert_eq!(stage.calls(), n);
        assert_eq!(
            stage.raw_args(n),
            format!("--store\n{expected_store}\nsearch")
        );
    }

    use std::os::unix::ffi::OsStrExt;
    let before = stage.calls();
    let bad = std::ffi::OsStr::from_bytes(b"/tmp/bad\xffstore");
    let out = Command::new(BIN)
        .args(["roster"])
        .env("EDU_ONT_BIN", &stage.engine)
        .env(MODE, &stage.dir)
        .env("EDU_ACADEMY_STORE", bad)
        .env_remove("EDU_ACADEMY_SESSION")
        .output()
        .expect("execute edu-academy-memory");
    assert_eq!(out.status.code(), Some(2));
    assert_eq!(stage.calls(), before);
    let err: Value = serde_json::from_slice(&out.stderr).expect("JSON refusal on stderr");
    assert_eq!(err["error"]["code"], "usage");
    assert_eq!(err["error"]["field"], "EDU_ACADEMY_STORE");
}

// ---------------------------------------------------------------- inquiry & scan

fn inquiry_log_picks_counter_is_idempotent_and_retries_conflict() {
    let mut stage = Stage::new();
    // 1. Existing |1 with different summary -> picks |2, hits revision_conflict -> retries |3.
    stage.answer(student("stu-a", json!({})));
    stage.answer(found(
        "inquiry",
        &[(
            "stu-a|2040-01-02|1".to_owned(),
            json!({"topic": "schedule", "summary": "earlier ask"}),
        )],
        None,
    ));
    stage.answer(json!({"status": "refused", "code": "revision_conflict", "message": "exists"}));
    stage.answer(object(
        "inquiry",
        "stu-a|2040-01-02|2",
        "r1",
        json!({"topic": "schedule", "summary": "different ask"}),
    ));
    stage.answer(applied("applied"));
    let out = stage.run(&[
        "inquiry",
        "log",
        "stu-a",
        "2040-01-02",
        "--channel",
        "call",
        "--asker",
        "parent",
        "--topic",
        "schedule",
        "--summary",
        "move to Thursday",
        "--lesson-date",
        "2040-01-04",
        "--counseling",
        "2040-01-05",
    ]);
    assert_eq!(out.code, 0, "{}", out.stderr);
    assert_eq!(
        out.json(),
        json!({"action": "log_inquiry", "key": "stu-a|2040-01-02|3", "outcome": "applied"})
    );
    let (_, apply_conflict) = stage.call(3);
    assert_eq!(
        apply_conflict["parameters"]["inquiry"],
        id("inquiry", "stu-a|2040-01-02|2")
    );
    let (_, apply_ok) = stage.call(5);
    assert_eq!(
        apply_ok["parameters"]["inquiry"],
        id("inquiry", "stu-a|2040-01-02|3")
    );
    assert_eq!(
        apply_ok["parameters"]["counseling"],
        id("counseling", "stu-a|2040-01-05")
    );
    assert_eq!(apply_ok["parameters"]["lesson_date"], "2040-01-04");

    // 2. Rerun with same topic + summary -> already_applied with existing key, no apply call.
    stage.answer(student("stu-a", json!({})));
    stage.answer(found(
        "inquiry",
        &[(
            "stu-a|2040-01-02|3".to_owned(),
            json!({"topic": "schedule", "summary": "move to Thursday"}),
        )],
        None,
    ));
    let before = stage.calls();
    let out = stage.run(&[
        "inquiry",
        "log",
        "stu-a",
        "2040-01-02",
        "--channel",
        "call",
        "--asker",
        "parent",
        "--topic",
        "schedule",
        "--summary",
        "move to Thursday",
    ]);
    assert_eq!(out.code, 0, "{}", out.stderr);
    assert_eq!(
        out.json(),
        json!({"action": "log_inquiry", "key": "stu-a|2040-01-02|3", "outcome": "already_applied"})
    );
    assert_eq!(stage.calls(), before + 2);
}

fn inquiry_log_deduplicates_on_revision_conflict_retry() {
    let mut stage = Stage::new();
    // Initial search sees 0 inquiries; first apply for |1 hits revision_conflict
    // after a concurrent caller logged the same (topic, summary) with another --channel.
    stage.answer(student("stu-a", json!({})));
    stage.answer(found("inquiry", &[], None));
    stage.answer(json!({"status": "refused", "code": "revision_conflict", "message": "exists"}));
    stage.answer(object(
        "inquiry",
        "stu-a|2040-01-06|1",
        "r1",
        json!({
            "channel": "call",
            "asker_role": "parent",
            "topic": "schedule",
            "summary": "Move Thursday class to Friday"
        }),
    ));
    let out = stage.run(&[
        "inquiry",
        "log",
        "stu-a",
        "2040-01-06",
        "--channel",
        "messenger",
        "--asker",
        "parent",
        "--topic",
        "schedule",
        "--summary",
        "Move Thursday class to Friday",
    ]);
    assert_eq!(out.code, 0, "{}", out.stderr);
    assert_eq!(
        out.json(),
        json!({"action": "log_inquiry", "key": "stu-a|2040-01-06|1", "outcome": "already_applied"})
    );
    assert_eq!(stage.calls(), 4);
    let (get_args, _) = stage.call(4);
    assert_eq!(get_args, "get");
}

fn inquiry_clock_defaults_leave_out_clock_from_hash_and_rerun() {
    let mut stage = Stage::new();
    let key = "stu-a|2040-01-02|1";
    // approve with defaulted --at: two runs 1.1s apart produce the same request_id.
    let mut ids = Vec::new();
    for round in 0..2 {
        if round == 1 {
            std::thread::sleep(std::time::Duration::from_millis(1100));
        }
        stage.answer(object(
            "inquiry",
            key,
            "r1",
            json!({"state": "pending_approval"}),
        ));
        stage.answer(applied("applied"));
        let out = stage.run(&[
            "inquiry",
            "approve",
            key,
            "--by",
            "vice_principal",
            "--provenance",
            "human_confirmed",
            "--channel",
            "in_person",
        ]);
        assert_eq!(out.code, 0, "{}", out.stderr);
        let (_, apply) = stage.call(stage.calls());
        ids.push((
            apply["request_id"].clone(),
            apply["parameters"]["approved_at"].clone(),
        ));
    }
    assert_eq!(ids[0].0, ids[1].0);
    assert_ne!(ids[0].1, ids[1].1);

    // Rerun of approve with defaulted --at when already approved on an earlier date -> already_applied.
    stage.answer(object(
        "inquiry",
        key,
        "r2",
        json!({
            "state": "pending_approval",
            "approved_role": "vice_principal",
            "approved_provenance": "human_confirmed",
            "approved_channel": "in_person",
            "approved_at": "2040-01-01T00:00:00Z"
        }),
    ));
    let out = stage.run(&[
        "inquiry",
        "approve",
        key,
        "--by",
        "vice_principal",
        "--provenance",
        "human_confirmed",
        "--channel",
        "in_person",
    ]);
    assert_eq!(out.json()["outcome"], "already_applied");

    // Rerun of done with defaulted --on when already done on an earlier date -> already_applied.
    stage.answer(student("stu-a", json!({})));
    stage.answer(object(
        "inquiry",
        key,
        "r3",
        json!({
            "state": "done",
            "outcome": "completed as agreed",
            "resolved_on": "2040-01-01"
        }),
    ));
    let out = stage.run(&["inquiry", "done", key, "--outcome", "completed as agreed"]);
    assert_eq!(out.code, 0, "{}", out.stderr);
    assert_eq!(out.json()["outcome"], "already_applied");
}

fn inquiry_list_orders_bounds_and_redacts_phones() {
    let mut stage = Stage::new();
    let mut rows = vec![
        (
            "stu-a|2040-01-02|2".to_owned(),
            json!({"received_on": "2040-01-02", "state": "open", "topic": "schedule", "asker_role": "parent", "summary": "call 010-0000-0000 please"}),
        ),
        (
            "stu-a|2040-01-02|10".to_owned(),
            json!({"received_on": "2040-01-02", "state": "accepted", "topic": "materials", "asker_role": "student", "summary": "가".repeat(60)}),
        ),
        (
            "stu-a|2040-01-03|1".to_owned(),
            json!({"received_on": "2040-01-03", "state": "pending_approval", "topic": "assessment", "asker_role": "parent", "summary": "newest date"}),
        ),
    ];
    for i in 1..=60 {
        rows.push((
            format!("stu-b|2039-12-01|{i}"),
            json!({"received_on": "2039-12-01", "state": "open", "topic": "other", "asker_role": "other", "summary": "x".repeat(120)}),
        ));
    }
    stage.answer(found("inquiry", &rows, None));
    let out = stage.run(&["inquiry", "list", "--student", "stu-a", "--state", "open"]);
    assert_eq!(out.code, 0, "{}", out.stderr);
    assert!(out.stdout.len() <= 4000, "{}", out.stdout.len());
    let lines: Vec<&str> = out.stdout.lines().collect();
    assert!(
        lines[0].starts_with("stu-a|2040-01-03|1 pending_approval assessment parent: newest date")
    );
    assert!(
        lines[1].starts_with("stu-a|2040-01-02|10 accepted materials student: 가")
            && lines[1].ends_with('…'),
        "{}",
        lines[1]
    );
    assert_eq!(
        lines[2],
        "stu-a|2040-01-02|2 open schedule parent: call [redacted] please"
    );
    assert!(!out.stdout.contains("010-0000-0000"));
    assert!(lines.iter().all(|l| l.len() < 130));
    assert!(
        lines
            .last()
            .unwrap()
            .ends_with(" more; filter with --student/--state or ont search inquiry)"),
        "{}",
        lines.last().unwrap()
    );
    let (_, search) = stage.call(1);
    assert_eq!(
        search["where"],
        json!({"all": [{"eq": ["student", id("student", "stu-a")]}, {"eq": ["state", "open"]}]})
    );
}

fn remind_open_passes_kind_lesson_date_and_inquiry_only_when_given() {
    let mut stage = Stage::new();
    stage.answer(unavailable());
    stage.answer(applied("applied"));
    let out = stage.run(&[
        "remind",
        "open",
        "r-k1",
        "--text",
        "send parent notice",
        "--student",
        "stu-a",
        "--provenance",
        "planned",
        "--kind",
        "parent_notice",
        "--lesson-date",
        "2040-01-02",
        "--inquiry",
        "stu-a|2040-01-02|1",
    ]);
    assert_eq!(out.code, 0, "{}", out.stderr);
    let (_, apply) = stage.call(2);
    assert_eq!(apply["parameters"]["kind"], "parent_notice");
    assert_eq!(apply["parameters"]["lesson_date"], "2040-01-02");
    assert_eq!(
        apply["parameters"]["inquiry"],
        id("inquiry", "stu-a|2040-01-02|1")
    );

    stage.answer(unavailable());
    stage.answer(applied("applied"));
    let out = stage.run(&[
        "remind",
        "open",
        "r-k2",
        "--text",
        "plain reminder",
        "--provenance",
        "planned",
    ]);
    assert_eq!(out.code, 0, "{}", out.stderr);
    let (_, apply) = stage.call(4);
    assert!(apply["parameters"].get("kind").is_none());
    assert!(apply["parameters"].get("lesson_date").is_none());
    assert!(apply["parameters"].get("inquiry").is_none());
}

fn brief_leaves_out_inquiries_on_v3_unavailable() {
    let mut stage = Stage::new();
    stage.answer(student("stu-a", json!({})));
    for ty in [
        "textbook_binding",
        "observation",
        "lesson_note",
        "reminder",
        "counseling",
    ] {
        stage.answer(found(ty, &[], None));
    }
    stage.answer(unavailable());
    stage.answer(unknown_function());
    let out = stage.run(&["brief", "stu-a"]);
    assert_eq!(out.code, 0, "{}", out.stderr);
    let headings: Vec<&str> = out
        .stdout
        .lines()
        .filter(|l| l.starts_with("## "))
        .collect();
    assert_eq!(headings.len(), 6);
    assert!(!out.stdout.contains("## inquiries"));
}

fn inquiry_text_guard_refuses_phone_and_stored_name_without_leaking() {
    let mut stage = Stage::new();
    // 1. Phone form in --summary is refused before any engine call.
    let out = stage.run(&[
        "inquiry",
        "log",
        "stu-a",
        "2040-01-02",
        "--channel",
        "call",
        "--asker",
        "parent",
        "--topic",
        "schedule",
        "--summary",
        "reach 010-0000-0000",
    ]);
    assert_eq!(out.code, 2);
    assert_eq!(out.error()["code"], "pii_in_text");
    assert_eq!(out.error()["field"], "--summary");
    assert!(!out.stderr.contains("010-0000-0000"));
    assert!(!out.stderr.contains("reach"));
    assert_eq!(stage.calls(), 0);

    // 2. Phone form in decide --outcome and done --outcome refused before any engine call.
    for args in [
        vec![
            "inquiry",
            "decide",
            "stu-a|2040-01-02|1",
            "declined",
            "--by",
            "teacher",
            "--provenance",
            "human_confirmed",
            "--outcome",
            "called +82 10-0000-0000",
        ],
        vec![
            "inquiry",
            "done",
            "stu-a|2040-01-02|1",
            "--outcome",
            "texted 02-000-0000",
        ],
    ] {
        let out = stage.run(&args);
        assert_eq!(out.code, 2);
        assert_eq!(out.error()["code"], "pii_in_text");
        assert_eq!(out.error()["field"], "--outcome");
        assert!(!out.stderr.contains("0000"));
    }
    assert_eq!(stage.calls(), 0);

    // 3. Stored name (2+ chars) refused after get("student", slug), without leaking the name.
    stage.answer(student("stu-a", json!({"name": "Invented Alpha"})));
    let out = stage.run(&[
        "inquiry",
        "log",
        "stu-a",
        "2040-01-02",
        "--channel",
        "call",
        "--asker",
        "parent",
        "--topic",
        "schedule",
        "--summary",
        "Invented Alpha wants Thursday",
    ]);
    assert_eq!(out.code, 2);
    assert_eq!(out.error()["code"], "pii_in_text");
    assert_eq!(out.error()["field"], "--summary");
    assert!(!out.stderr.contains("Invented Alpha"));
    assert_eq!(stage.calls(), 1);

    // 4. Stored name of 1 character is NOT matched.
    stage.answer(student("stu-a", json!({"name": "김"})));
    stage.answer(found("inquiry", &[], None));
    stage.answer(applied("applied"));
    let out = stage.run(&[
        "inquiry",
        "log",
        "stu-a",
        "2040-01-02",
        "--channel",
        "call",
        "--asker",
        "parent",
        "--topic",
        "schedule",
        "--summary",
        "김치 관련 아님 수업 변경",
    ]);
    assert_eq!(out.code, 0, "{}", out.stderr);
}

fn show_inquiry_redacts_phone_forms_in_summary_and_outcome_only() {
    let mut stage = Stage::new();
    let key = "stu-a|2040-01-02|1";
    stage.answer(object(
        "inquiry",
        key,
        "r1",
        json!({
            "student": id("student", "stu-a"),
            "received_on": "2040-01-02",
            "channel": "call",
            "asker_role": "parent",
            "topic": "schedule",
            "summary": "call 010-0000-0000",
            "state": "done",
            "outcome": "replied via 02-000-0000"
        }),
    ));
    let out = stage.run(&["show", "inquiry", key]);
    assert_eq!(out.code, 0, "{}", out.stderr);
    assert!(
        out.stdout.contains("summary: call [redacted]\n"),
        "{}",
        out.stdout
    );
    assert!(
        out.stdout.contains("outcome: replied via [redacted]\n"),
        "{}",
        out.stdout
    );
    assert!(!out.stdout.contains("010-0000-0000"));
    assert!(!out.stdout.contains("02-000-0000"));

    // Reminders keep today's output without redaction.
    stage.answer(object(
        "reminder",
        "r-1",
        "r2",
        json!({"text": "call 010-0000-0000", "status": "open"}),
    ));
    let out = stage.run(&["show", "reminder", "r-1"]);
    assert_eq!(out.code, 0, "{}", out.stderr);
    assert!(out.stdout.contains("text: call 010-0000-0000\n"));
}

fn scan_counts_hits_and_exits_one_without_printing_values() {
    let mut stage = Stage::new();
    stage.answer(found(
        "inquiry",
        &[
            (
                "stu-a|2040-01-02|1".to_owned(),
                json!({"summary": "clean", "outcome": "clean"}),
            ),
            (
                "stu-a|2040-01-02|2".to_owned(),
                json!({"summary": "call 010-0000-0000"}),
            ),
            (
                "stu-a|2040-01-02|3".to_owned(),
                json!({"summary": "clean", "outcome": "used 01000000000"}),
            ),
        ],
        None,
    ));
    stage.answer(found(
        "reminder",
        &[
            (
                "r-plain".to_owned(),
                json!({"text": "010-0000-0000 ignored because no kind", "status": "open"}),
            ),
            (
                "r-kind-clean".to_owned(),
                json!({"text": "2040-01-02 clean", "kind": "follow_up", "status": "open"}),
            ),
            (
                "r-kind-hit".to_owned(),
                json!({"text": "text +82 10-0000-0000", "kind": "parent_notice", "status": "open"}),
            ),
        ],
        None,
    ));
    let out = stage.run(&["scan"]);
    assert_eq!(out.code, 1, "{}", out.stderr);
    assert_eq!(
        out.json(),
        json!({
            "scanned": 5,
            "hits": 3,
            "keys": ["r-kind-hit", "stu-a|2040-01-02|2", "stu-a|2040-01-02|3"]
        })
    );
    assert!(!out.stdout.contains("010-0000-0000"));
    assert!(!out.stdout.contains("01000000000"));
    assert!(!out.stdout.contains("+82"));

    // Clean store exits 0.
    stage.answer(found("inquiry", &[], None));
    stage.answer(found("reminder", &[], None));
    let out = stage.run(&["scan"]);
    assert_eq!(out.code, 0, "{}", out.stderr);
    assert_eq!(out.json(), json!({"scanned": 0, "hits": 0, "keys": []}));
}

fn session_env_is_sent_only_when_valid() {
    let mut stage = Stage::new();
    // Valid session is sent on apply.
    stage.answer(unavailable());
    stage.answer(applied("applied"));
    let out = stage.run_with_session("sess-1:abc._", &["surface", "stu-a", "--text", "facts"]);
    assert_eq!(out.code, 0, "{}", out.stderr);
    let (_, apply) = stage.call(2);
    assert_eq!(apply["session"], "sess-1:abc._");

    // Malformed session (space or >64 chars or empty) is omitted.
    let too_long = "a".repeat(65);
    for bad in ["", "bad session", &too_long] {
        stage.answer(unavailable());
        stage.answer(applied("applied"));
        let out = stage.run_with_session(bad, &["surface", "stu-a", "--text", "facts"]);
        assert_eq!(out.code, 0, "{}", out.stderr);
        let (_, apply) = stage.call(stage.calls());
        assert!(apply.get("session").is_none(), "{bad}: {apply}");
    }
}

// ---------------------------------------------------------------- grade

const REQ_A: &str = "act-rq-00000000000000000000000000000001";
const REQ_B: &str = "act-rq-00000000000000000000000000000002";
const READ_AT: &str = "2040-01-02T08:00:00Z";
const SAID_AT: &str = "2040-01-03T04:05:06Z";
const SAID_LATER: &str = "2040-01-04T04:05:06Z";
const GRADE: [&str; 4] = ["grade", "stu-a", "11", "9000001"];
const GRADE_KEY: &str = "stu-a|11|9000001";
const BASIS: &str = "teacher_graded_written_answers";

/// A fake store with the student `stu-a`.
fn grade_stage() -> Stage {
    let stage = Stage::fake();
    let mut state = stage.store();
    state["objects"][fake_slot("student", "stu-a")] = json!({
        "head": "r0",
        "fields": {"slug": "stu-a", "name": "Invented Name", "status": "active"}
    });
    fs::write(stage.dir.join("fake.json"), state.to_string()).unwrap();
    stage
}

fn grade_run(stage: &Stage, more: &[&str]) -> Out {
    let args: Vec<&str> = GRADE.iter().chain(more).copied().collect();
    stage.run(&args)
}

/// `--written --final-score <score>` on the teacher's word.
fn grade_final(stage: &Stage, score: &str, request: &str, said: &str) -> Out {
    grade_run(
        stage,
        &[
            "--written",
            "--final-score",
            score,
            "--basis",
            BASIS,
            "--provenance",
            "teacher_confirmed",
            "--request",
            request,
            "--said-at",
            said,
        ],
    )
}

fn grade_answer(outcome: &str, applied: &[&str]) -> Value {
    json!({"action": "grade", "key": GRADE_KEY, "outcome": outcome, "applied": applied})
}

/// The `action batch` requests the stage's engine received, in order.
fn batches(stage: &Stage) -> Vec<Value> {
    (1..=stage.calls())
        .map(|n| stage.call(n))
        .filter(|(argv, _)| argv == "action\nbatch")
        .map(|(_, request)| request)
        .collect()
}

fn grade_fields(stage: &Stage) -> Value {
    stage.stored("assessment_grade", GRADE_KEY).unwrap()
}

fn grade_builds_one_batch_in_order() {
    let stage = grade_stage();
    let out = grade_run(
        &stage,
        &[
            "--server-score",
            "91",
            "--observed-at",
            READ_AT,
            "--label",
            "Invented Test",
            "--taken",
            "2040-01-02",
            "--written",
            "--final-score",
            "78",
            "--basis",
            BASIS,
            "--provenance",
            "teacher_confirmed",
            "--request",
            REQ_A,
            "--said-at",
            SAID_AT,
        ],
    );
    assert_eq!(out.code, 0, "{}", out.stderr);
    assert_eq!(
        out.json(),
        grade_answer(
            "applied",
            &[
                "open_grade",
                "record_server_score",
                "mark_written_items",
                "record_final_score"
            ]
        )
    );
    // The function first, then the student (the label's guard), then the
    // grade, then one batch.
    let argv: Vec<String> = (1..=stage.calls()).map(|n| stage.call(n).0).collect();
    assert_eq!(
        argv,
        ["fn\nsql_student_grades", "get", "get", "action\nbatch"]
    );
    assert_eq!(stage.call(1).1, json!({"parameters": {"student": "stu-a"}}));
    assert_eq!(stage.call(2).1["id"], id("student", "stu-a"));
    assert_eq!(stage.call(3).1["id"], id("assessment_grade", GRADE_KEY));
    let batch = &batches(&stage)[0];
    let rid = batch["request_id"].as_str().unwrap();
    assert!(rid.starts_with("eam-") && rid.len() == 64, "{rid}");
    assert!(batch.get("session").is_none());
    let grade = id("assessment_grade", GRADE_KEY);
    let describe = json!({"test_label": "Invented Test", "taken_date": "2040-01-02"});
    let with = |mut p: Value| {
        for (k, v) in describe.as_object().unwrap() {
            p[k] = v.clone();
        }
        p
    };
    assert_eq!(
        batch["actions"],
        json!([
            {"action_type": "open_grade", "request_id": "open_grade", "parameters": with(json!({
                "grade": grade, "student": id("student", "stu-a"),
                "ass_no": "11", "testing_no": "9000001"}))},
            {"action_type": "record_server_score", "request_id": "record_server_score",
             "parameters": with(json!({"grade": grade, "server_score": 91,
                "server_observed_at": READ_AT}))},
            {"action_type": "mark_written_items", "request_id": "mark_written_items",
             "parameters": with(json!({"grade": grade, "provenance": "teacher_confirmed",
                "written_request": REQ_A, "written_at": SAID_AT}))},
            {"action_type": "record_final_score", "request_id": "record_final_score",
             "parameters": with(json!({"grade": grade, "final_score": 78, "basis": BASIS,
                "provenance": "teacher_confirmed", "final_request": REQ_A,
                "final_at": SAID_AT}))},
        ])
    );
    let stored = grade_fields(&stage);
    assert_eq!(stored["final_score"], 78);
    assert_eq!(stored["server_score"], 91);
    assert_eq!(stored["written_items"], true);

    // A grade that exists gets no open_grade; the session rides on the batch.
    let out = stage.run_with_session(
        "sess-1:abc",
        &[
            "grade",
            "stu-a",
            "11",
            "9000001",
            "--server-score",
            "93",
            "--observed-at",
            "2040-01-05T08:00:00Z",
        ],
    );
    assert_eq!(out.code, 0, "{}", out.stderr);
    assert_eq!(
        out.json(),
        grade_answer("applied", &["record_server_score"])
    );
    let sent = batches(&stage);
    assert_eq!(sent[1]["session"], "sess-1:abc");
    // A server re-read keeps the teacher's final score.
    let stored = grade_fields(&stage);
    assert_eq!(
        (
            stored["server_score"].clone(),
            stored["final_score"].clone()
        ),
        (json!(93), json!(78))
    );
}

fn grade_refuses_a_teacher_write_without_its_word() {
    let cases: Vec<(Vec<&str>, &str)> = vec![
        // The teacher's word is required, whole and exact.
        (vec!["--written"], "usage"),
        (
            vec!["--written", "--provenance", "teacher_confirmed"],
            "usage",
        ),
        (
            vec![
                "--written",
                "--provenance",
                "teacher_confirmed",
                "--request",
                REQ_A,
            ],
            "usage",
        ),
        (
            vec![
                "--written",
                "--provenance",
                "human_confirmed",
                "--request",
                REQ_A,
                "--said-at",
                SAID_AT,
            ],
            "usage",
        ),
        (
            vec![
                "--final-score",
                "78",
                "--basis",
                BASIS,
                "--provenance",
                "planned",
                "--request",
                REQ_A,
                "--said-at",
                SAID_AT,
            ],
            "usage",
        ),
        (
            vec![
                "--final-score",
                "78",
                "--basis",
                BASIS,
                "--request",
                REQ_A,
                "--said-at",
                SAID_AT,
            ],
            "usage",
        ),
        (vec!["--withdraw"], "usage"),
        (
            vec!["--withdraw", "--provenance", "teacher_confirmed"],
            "usage",
        ),
        (
            vec![
                "--withdraw",
                "--provenance",
                "human_confirmed",
                "--request",
                REQ_A,
            ],
            "usage",
        ),
        // A word that goes with nothing a teacher says.
        (
            vec![
                "--server-score",
                "91",
                "--observed-at",
                READ_AT,
                "--provenance",
                "teacher_confirmed",
                "--request",
                REQ_A,
                "--said-at",
                SAID_AT,
            ],
            "usage",
        ),
        (
            vec![
                "--server-score",
                "91",
                "--observed-at",
                READ_AT,
                "--provenance",
                "teacher_confirmed",
            ],
            "usage",
        ),
        // A flag without its pair.
        (vec!["--server-score", "91"], "usage"),
        (vec!["--observed-at", READ_AT, "--written"], "usage"),
        (
            vec![
                "--final-score",
                "78",
                "--provenance",
                "teacher_confirmed",
                "--request",
                REQ_A,
                "--said-at",
                SAID_AT,
            ],
            "usage",
        ),
        (
            vec![
                "--basis",
                BASIS,
                "--server-score",
                "91",
                "--observed-at",
                READ_AT,
            ],
            "usage",
        ),
        (
            vec![
                "--final-score",
                "78",
                "--basis",
                BASIS,
                "--provenance",
                "teacher_confirmed",
                "--said-at",
                SAID_AT,
            ],
            "usage",
        ),
        // --withdraw stands alone.
        (
            vec![
                "--withdraw",
                "--provenance",
                "teacher_confirmed",
                "--request",
                REQ_A,
                "--server-score",
                "91",
                "--observed-at",
                READ_AT,
            ],
            "usage",
        ),
        (
            vec![
                "--withdraw",
                "--written",
                "--provenance",
                "teacher_confirmed",
                "--request",
                REQ_A,
                "--said-at",
                SAID_AT,
            ],
            "usage",
        ),
        (
            vec![
                "--withdraw",
                "--withdraw",
                "--provenance",
                "teacher_confirmed",
                "--request",
                REQ_A,
            ],
            "usage",
        ),
        // Forms.
        (
            vec!["--server-score", "9x", "--observed-at", READ_AT],
            "usage",
        ),
        (
            vec!["--server-score", "9.5", "--observed-at", READ_AT],
            "usage",
        ),
        (
            vec!["--server-score", "91", "--observed-at", "2040-01-02 08:00"],
            "invalid_input",
        ),
        (
            vec![
                "--server-score",
                "91",
                "--observed-at",
                READ_AT,
                "--taken",
                "2040-1-2",
            ],
            "invalid_input",
        ),
        (
            vec![
                "--written",
                "--provenance",
                "teacher_confirmed",
                "--request",
                REQ_A,
                "--said-at",
                "2040-01-03",
            ],
            "invalid_input",
        ),
    ];
    let stage = grade_stage();
    for (more, code) in cases {
        let out = grade_run(&stage, &more);
        assert_eq!(out.code, 2, "{more:?}: {}", out.stderr);
        assert_eq!(out.error()["code"], code, "{more:?}");
    }
    for bad in [
        ["grade", "stu-a", "x1", "9000001"],
        ["grade", "stu-a", "11", "9000 001"],
        ["grade", "Bad Slug", "11", "9000001"],
    ] {
        let mut args = bad.to_vec();
        args.extend(["--server-score", "91", "--observed-at", READ_AT]);
        let out = stage.run(&args);
        assert_eq!(out.code, 2, "{bad:?}");
        assert_eq!(out.error()["code"], "invalid_input", "{bad:?}");
    }
    // None of it reached the engine.
    assert_eq!(stage.calls(), 0);
}

fn grade_retry_is_already_applied() {
    let stage = grade_stage();
    let args = [
        "--server-score",
        "62",
        "--observed-at",
        READ_AT,
        "--written",
        "--provenance",
        "teacher_confirmed",
        "--request",
        REQ_A,
        "--said-at",
        SAID_AT,
    ];
    let out = grade_run(&stage, &args);
    assert_eq!(
        out.json(),
        grade_answer(
            "applied",
            &["open_grade", "record_server_score", "mark_written_items"]
        )
    );
    let calls = stage.calls();
    let out = grade_run(&stage, &args);
    assert_eq!(out.code, 0, "{}", out.stderr);
    assert_eq!(out.json(), grade_answer("already_applied", &[]));
    // The retry read the function and the grade and applied nothing.
    assert_eq!(stage.calls() - calls, 2);
    assert_eq!(batches(&stage).len(), 1);
    assert_eq!(stage.applied_actions().len(), 3);

    // The mark held, the score read again later is a new value.
    let out = grade_run(
        &stage,
        &[
            "--server-score",
            "62",
            "--observed-at",
            "2040-01-05T08:00:00Z",
        ],
    );
    assert_eq!(
        out.json(),
        grade_answer("applied", &["record_server_score"])
    );
    // The mark alone, under a new request: held, so nothing is applied.
    let out = grade_run(
        &stage,
        &[
            "--written",
            "--provenance",
            "teacher_confirmed",
            "--request",
            REQ_B,
            "--said-at",
            SAID_LATER,
        ],
    );
    assert_eq!(out.json(), grade_answer("already_applied", &[]));
    assert_eq!(batches(&stage).len(), 2);
    assert_eq!(grade_fields(&stage)["written_request"], REQ_A);
}

fn grade_retry_after_a_lost_answer_is_already_applied() {
    let stage = grade_stage();
    fs::write(stage.dir.join("lose_answer"), "").unwrap();
    let out = grade_final(&stage, "78", REQ_A, SAID_AT);
    // The batch was applied; the answer never came.
    assert_eq!(out.code, 3, "{}", out.stderr);
    assert_eq!(out.error()["code"], "engine_missing");
    assert_eq!(grade_fields(&stage)["final_score"], 78);
    fs::remove_file(stage.dir.join("lose_answer")).unwrap();
    let out = grade_final(&stage, "78", REQ_A, SAID_AT);
    assert_eq!(out.code, 0, "{}", out.stderr);
    assert_eq!(out.json(), grade_answer("already_applied", &[]));
    assert_eq!(batches(&stage).len(), 1);
    assert_eq!(stage.applied_actions().len(), 3);
}

fn grade_needs_a_score_or_a_mark() {
    let stage = grade_stage();
    for more in [
        vec![],
        vec!["--label", "Invented Test"],
        vec!["--taken", "2040-01-02"],
        vec!["--label", "Invented Test", "--taken", "2040-01-02"],
        vec![
            "--provenance",
            "teacher_confirmed",
            "--request",
            REQ_A,
            "--said-at",
            SAID_AT,
        ],
    ] {
        let out = grade_run(&stage, &more);
        assert_eq!(out.code, 2, "{more:?}");
        assert_eq!(out.error()["code"], "usage", "{more:?}");
    }
    assert_eq!(stage.calls(), 0);

    // A label or a date alone changes nothing the grade holds: it needs a
    // score to ride on.
    assert_eq!(grade_final(&stage, "78", REQ_A, SAID_AT).code, 0);
    let before = batches(&stage).len();
    let out = grade_run(
        &stage,
        &[
            "--written",
            "--label",
            "Another Invented Test",
            "--provenance",
            "teacher_confirmed",
            "--request",
            REQ_B,
            "--said-at",
            SAID_LATER,
        ],
    );
    assert_eq!(out.code, 2, "{}", out.stdout);
    assert_eq!(out.error()["code"], "usage");
    assert!(
        out.error()["detail"]
            .as_str()
            .unwrap()
            .contains("--server-score or --final-score")
    );
    assert_eq!(batches(&stage).len(), before);
    assert!(grade_fields(&stage).get("test_label").is_none());
    // The same label with a score is written.
    let out = grade_run(
        &stage,
        &[
            "--server-score",
            "91",
            "--observed-at",
            READ_AT,
            "--label",
            "Another Invented Test",
        ],
    );
    assert_eq!(
        out.json(),
        grade_answer("applied", &["record_server_score"])
    );
    assert_eq!(grade_fields(&stage)["test_label"], "Another Invented Test");
}

fn grade_correction_repeating_written_keeps_the_new_final() {
    let stage = grade_stage();
    let out = grade_run(
        &stage,
        &[
            "--server-score",
            "62",
            "--observed-at",
            READ_AT,
            "--written",
            "--final-score",
            "70",
            "--basis",
            BASIS,
            "--provenance",
            "teacher_confirmed",
            "--request",
            REQ_A,
            "--said-at",
            SAID_AT,
        ],
    );
    assert_eq!(
        out.json(),
        grade_answer(
            "applied",
            &[
                "open_grade",
                "record_server_score",
                "mark_written_items",
                "record_final_score"
            ]
        )
    );
    // The correction repeats --written; the mark is left out of its batch.
    let out = grade_final(&stage, "78", REQ_B, SAID_LATER);
    assert_eq!(out.code, 0, "{}", out.stderr);
    assert_eq!(out.json(), grade_answer("applied", &["record_final_score"]));
    let stored = grade_fields(&stage);
    assert_eq!(stored["final_score"], 78);
    assert_eq!(stored["final_request"], REQ_B);
    assert_eq!(stored["written_request"], REQ_A);
    assert_eq!(stored["server_score"], 62);
    // --written alone on a marked grade, under a new request, is held.
    let before = stage.applied_actions().len();
    let out = grade_run(
        &stage,
        &[
            "--written",
            "--provenance",
            "teacher_confirmed",
            "--request",
            "act-rq-00000000000000000000000000000003",
            "--said-at",
            "2040-01-06T00:00:00Z",
        ],
    );
    assert_eq!(out.json(), grade_answer("already_applied", &[]));
    assert_eq!(stage.applied_actions().len(), before);
    assert_eq!(grade_fields(&stage)["final_score"], 78);
}

fn grade_correction_back_to_an_earlier_value_is_written() {
    let stage = grade_stage();
    let first = grade_final(&stage, "78", REQ_A, SAID_AT);
    assert_eq!(
        first.json(),
        grade_answer(
            "applied",
            &["open_grade", "mark_written_items", "record_final_score"]
        )
    );
    let second = grade_final(&stage, "70", REQ_B, SAID_LATER);
    assert_eq!(
        second.json(),
        grade_answer("applied", &["record_final_score"])
    );
    // The same words as the first: the grade's head moved, so the id is new
    // and the batch is applied, not replayed.
    let third = grade_final(&stage, "78", REQ_A, SAID_AT);
    assert_eq!(third.code, 0, "{}", third.stderr);
    assert_eq!(
        third.json(),
        grade_answer("applied", &["record_final_score"])
    );
    assert_eq!(grade_fields(&stage)["final_score"], 78);
    let sent = batches(&stage);
    assert_eq!(sent.len(), 3);
    assert_ne!(sent[0]["request_id"], sent[2]["request_id"]);
    assert_ne!(sent[1]["request_id"], sent[2]["request_id"]);
}

fn grade_withdraw_applies_alone_and_a_withdrawn_grade_counts_as_missing() {
    let stage = grade_stage();
    let write = ["--server-score", "91", "--observed-at", READ_AT];
    let withdraw = [
        "--withdraw",
        "--provenance",
        "teacher_confirmed",
        "--request",
        REQ_A,
    ];
    // Nothing to withdraw: nothing is applied.
    let out = grade_run(&stage, &withdraw);
    assert_eq!(out.json(), grade_answer("already_applied", &[]));
    assert!(batches(&stage).is_empty());

    assert_eq!(
        grade_run(&stage, &write).json(),
        grade_answer("applied", &["open_grade", "record_server_score"])
    );
    let out = grade_run(&stage, &withdraw);
    assert_eq!(out.code, 0, "{}", out.stderr);
    assert_eq!(out.json(), grade_answer("applied", &["withdraw_grade"]));
    let sent = batches(&stage);
    assert_eq!(
        sent[1]["actions"],
        json!([{"action_type": "withdraw_grade", "request_id": "withdraw_grade",
                "parameters": {"grade": id("assessment_grade", GRADE_KEY),
                    "provenance": "teacher_confirmed", "request": REQ_A}}])
    );
    // The withdrawn grade reads as missing: withdrawing again is held ...
    let out = grade_run(&stage, &withdraw);
    assert_eq!(out.json(), grade_answer("already_applied", &[]));
    assert_eq!(batches(&stage).len(), 2);
    // ... and the first write's words write again, under a new id.
    let out = grade_run(&stage, &write);
    assert_eq!(out.code, 0, "{}", out.stderr);
    assert_eq!(
        out.json(),
        grade_answer("applied", &["open_grade", "record_server_score"])
    );
    let sent = batches(&stage);
    assert_ne!(sent[0]["request_id"], sent[2]["request_id"]);
    assert_eq!(grade_fields(&stage)["server_score"], 91);
}

fn grade_on_a_version_4_store_stops_before_any_write() {
    let mut stage = Stage::new();
    stage.answer(
        json!({"status": "refused", "code": "unknown_function", "field": "/name",
                        "message": "a function of a domain listed by describe"}),
    );
    let out = grade_run(&stage, &["--server-score", "91", "--observed-at", READ_AT]);
    assert_eq!(out.code, 2);
    assert_eq!(out.error()["code"], "unknown_function");
    assert_eq!(stage.calls(), 1);
    assert_eq!(stage.call(1).0, "fn\nsql_student_grades");
}

fn grade_label_passes_the_stored_name_guard() {
    let stage = grade_stage();
    let out = grade_run(
        &stage,
        &[
            "--server-score",
            "91",
            "--observed-at",
            READ_AT,
            "--label",
            "Review of Invented Name",
        ],
    );
    assert_eq!(out.code, 2, "{}", out.stdout);
    assert_eq!(out.error()["code"], "pii_in_text");
    assert_eq!(out.error()["field"], "--label");
    assert!(!out.stderr.contains("Invented"));
    assert!(!out.stderr.contains("Review"));
    assert!(batches(&stage).is_empty());
    assert!(stage.stored("assessment_grade", GRADE_KEY).is_none());
}

fn grade_batch_is_all_or_none_and_keeps_the_engines_refusal() {
    let stage = grade_stage();
    // A negative score reaches the engine, which refuses the whole batch.
    let out = grade_run(&stage, &["--server-score", "-5", "--observed-at", READ_AT]);
    assert_eq!(out.code, 2, "{}", out.stdout);
    assert_eq!(out.error()["code"], "submission_criteria");
    assert!(
        out.error()["detail"]
            .as_str()
            .unwrap()
            .contains("score_negative")
    );
    assert_eq!(
        batches(&stage)[0]["actions"][1]["parameters"]["server_score"],
        -5
    );
    // open_grade, applied first, was rolled back with it.
    assert!(stage.stored("assessment_grade", GRADE_KEY).is_none());
    assert!(stage.applied_actions().is_empty());
    // A student the store does not hold is refused by open_grade.
    let out = stage.run(&[
        "grade",
        "stu-z",
        "11",
        "9000001",
        "--server-score",
        "91",
        "--observed-at",
        READ_AT,
    ]);
    assert_eq!(out.code, 2);
    assert_eq!(out.error()["code"], "submission_criteria");
    assert!(
        out.error()["detail"]
            .as_str()
            .unwrap()
            .contains("student_missing")
    );
}

fn grade_no_written_applies_without_teacher_word_and_grades_normalizes_v5() {
    let stage = grade_stage();
    // --no-written writes without any teacher-word flag.
    let args = [
        "--server-score",
        "85",
        "--observed-at",
        READ_AT,
        "--no-written",
        "--label",
        "Multiple Choice Quiz",
    ];
    let out = grade_run(&stage, &args);
    assert_eq!(out.code, 0, "{}", out.stderr);
    assert_eq!(
        out.json(),
        grade_answer(
            "applied",
            &[
                "open_grade",
                "record_server_score",
                "record_no_written_items"
            ]
        )
    );
    assert_eq!(grade_fields(&stage)["written_items"], false);
    // Retrying is already_applied.
    assert_eq!(
        grade_run(&stage, &args).json(),
        grade_answer("already_applied", &[])
    );
    // Combining --no-written with --written, --final-score, --withdraw or --provenance is usage.
    for bad in [
        vec![
            "--no-written",
            "--written",
            "--provenance",
            "teacher_confirmed",
            "--request",
            REQ_A,
            "--said-at",
            SAID_AT,
        ],
        vec![
            "--no-written",
            "--final-score",
            "70",
            "--basis",
            BASIS,
            "--provenance",
            "teacher_confirmed",
            "--request",
            REQ_A,
            "--said-at",
            SAID_AT,
        ],
        vec![
            "--no-written",
            "--withdraw",
            "--provenance",
            "teacher_confirmed",
            "--request",
            REQ_A,
        ],
        vec!["--no-written", "--provenance", "teacher_confirmed"],
    ] {
        let out = grade_run(&stage, &bad);
        assert_eq!(out.code, 2, "{bad:?}");
        assert_eq!(out.error()["code"], "usage", "{bad:?}");
    }

    // `grades` normalizes legacy v5 `server_only` rows to `not_confirmed` with empty score_of_record.
    let mut stage = Stage::new();
    let mut legacy = grade_row("11", "9000001", "server_only", "Unchecked Test");
    legacy["score_of_record"] = json!("85");
    legacy["server_score"] = json!("85");
    let mut no_w = grade_row("11", "9000002", "no_written", "No Written Test");
    no_w["score_of_record"] = json!("90");
    no_w["server_score"] = json!("90");
    stage.answer(grades_answer(&[legacy, no_w]));
    stage.answer(student("stu-a", json!({})));
    let out = stage.run(&["grades", "stu-a"]);
    assert_eq!(out.code, 0, "{}", out.stderr);
    let rows: Vec<Value> = out
        .stdout
        .lines()
        .map(|l| serde_json::from_str(l).unwrap())
        .collect();
    assert_eq!(rows.len(), 2);
    assert_eq!(rows[0]["grade_state"], "not_confirmed");
    assert_eq!(rows[0]["score_of_record"], "");
    assert_eq!(rows[0]["server_score"], "85");
    assert_eq!(rows[1]["grade_state"], "no_written");
    assert_eq!(rows[1]["score_of_record"], "90");
}

// ---------------------------------------------------------------- version 7

/// Every write that names a pupil, the pupil called by `word`; `form` is an
/// `@file`. `student` and `import` stand apart: they may make a pupil.
fn pupil_writes(word: &str, form: &str) -> Vec<Vec<String>> {
    let inquiry = format!("{word}|2040-01-04|1");
    let request = "act-rq-00000000000000000000000000000001";
    let lines: Vec<Vec<&str>> = vec![
        vec!["surface", word, "--text", "- new facts"],
        vec![
            "bind",
            word,
            "55",
            "--label",
            "New Book",
            "--provenance",
            "planned",
        ],
        vec!["unbind", word, "12"],
        vec![
            "observed",
            word,
            "clinic",
            class::DAY,
            "--at",
            "2040-01-05T09:30:00Z",
            "--summary",
            "done",
        ],
        vec![
            "note",
            word,
            class::DAY,
            "--provenance",
            "local_state",
            "--text",
            "a new note",
        ],
        vec![
            "remind",
            "open",
            "r-new",
            "--text",
            "x",
            "--student",
            word,
            "--provenance",
            "planned",
            "--inquiry",
            &inquiry,
        ],
        vec![
            "counsel",
            "prepare",
            word,
            "2040-01-06",
            "--purpose",
            "p",
            "--form",
            form,
        ],
        vec!["counsel", "result", word, "2040-01-06", "--result", form],
        vec![
            "inquiry",
            "log",
            word,
            "2040-01-04",
            "--channel",
            "call",
            "--asker",
            "parent",
            "--topic",
            "other",
            "--summary",
            "new",
        ],
        vec![
            "inquiry",
            "log",
            word,
            "2040-01-04",
            "--channel",
            "call",
            "--asker",
            "parent",
            "--topic",
            "other",
            "--summary",
            "new",
        ],
        vec!["inquiry", "approval-request", &inquiry],
        vec![
            "grade",
            word,
            "11",
            "9009",
            "--server-score",
            "50",
            "--observed-at",
            "2040-01-05T08:00:00Z",
            "--written",
            "--provenance",
            "teacher_confirmed",
            "--request",
            request,
            "--said-at",
            "2040-01-05T09:00:00Z",
        ],
        vec!["day-close", class::DAY, word],
    ];
    lines
        .iter()
        .map(|l| l.iter().map(|a| (*a).to_owned()).collect())
        .collect()
}

/// Every command that names a pupil, called by `word`.
fn pupil_commands(word: &str, form: &str) -> Vec<Vec<String>> {
    let key = format!("{word}|2040-01-04|1");
    let mut all = pupil_writes(word, form);
    let lines: Vec<Vec<&str>> = vec![
        vec!["brief", word],
        vec!["class-start", class::DAY, word],
        vec!["show", "student", word],
        vec!["show", "inquiry", &key],
        vec!["show", "observation", &key],
        vec!["due", word, class::DAY],
        vec!["grades", word],
        vec!["inquiry", "list", "--student", word],
        vec![
            "remind",
            "open",
            "r-new",
            "--text",
            "x",
            "--provenance",
            "planned",
            "--inquiry",
            &key,
        ],
        vec!["counsel", "close", word, "2040-01-03"],
        vec![
            "inquiry",
            "approve",
            &key,
            "--by",
            "teacher",
            "--provenance",
            "human_confirmed",
            "--channel",
            "call",
        ],
        vec![
            "inquiry",
            "decide",
            &key,
            "accepted",
            "--by",
            "teacher",
            "--provenance",
            "human_confirmed",
            "--outcome",
            "agreed",
        ],
        vec!["inquiry", "done", &key, "--outcome", "told"],
        vec![
            "grade",
            word,
            "11",
            "9001",
            "--withdraw",
            "--provenance",
            "teacher_confirmed",
            "--request",
            "act-rq-00000000000000000000000000000001",
        ],
    ];
    all.extend(
        lines
            .iter()
            .map(|l| l.iter().map(|a| (*a).to_owned()).collect()),
    );
    all
}

/// The line is refused with the code; `day-close` says so on standard output.
fn assert_refused(out: &Out, line: &[String], code: &str) {
    let (status, text) = if line[0] == "day-close" {
        (1, &out.stdout)
    } else {
        assert_eq!(out.stdout, "", "{line:?}");
        (2, &out.stderr)
    };
    assert_eq!(out.code, status, "{line:?}: {} {}", out.stdout, out.stderr);
    let refusal: Value = serde_json::from_str(text.trim()).unwrap();
    assert_eq!(refusal["error"]["code"], code, "{line:?}: {refusal}");
}

/// A workspace with one registry row of the word.
fn registry_of(stage: &Stage, word: &str) -> String {
    let registry = format!(
        "| Slug | Student Name | Status |\n|---|---|---|\n| {word} | Invented Nu | active |\n"
    );
    let ledger = "| bookNo | Book Name | Provenance | Status |\n|---|---|---|---|\n| 12 | Invented Book | planned | ACTIVE |\n";
    let log = "## 2040-01-04 lesson\nread\n";
    let root = stage.workspace(&[
        ("students/REGISTRY.md", &registry),
        (&format!("students/{word}/textbook-ledger.md"), ledger),
        (&format!("students/{word}/progress-log.md"), log),
    ]);
    root.to_str().unwrap().to_owned()
}

/// Rules 2 and 5: every reading command prints on version 7 what it prints on
/// version 6, whichever of their three names a pupil is called by.
fn alias_same_bytes() {
    let old = class::version_6();
    let six = Stage::class(6, &old);
    let seven = Stage::class(7, &class::version_7(class::version_6()));
    for line in class::reads(&old) {
        let (a, b) = (six.run_line(&line), seven.run_line(&line));
        assert_eq!(b.stdout, a.stdout, "{line:?}: {}", b.stderr);
        assert_eq!((b.code, b.stderr), (a.code, a.stderr), "{line:?}");
        assert!(!b.stdout.contains("p-"), "{line:?}: {}", b.stdout);
    }
    let roster = seven.run(&["roster"]).stdout;
    let words: Vec<&str> = roster.lines().map(|l| &l[..5]).collect();
    assert_eq!(words, ["stu-a", "stu-b", "stu-c"]);
    for (command, tail) in [("brief", None), ("due", Some(class::DAY)), ("grades", None)] {
        let said = |name: &str| {
            let line: Vec<&str> = [command, name].into_iter().chain(tail).collect();
            let out = seven.run(&line);
            assert_eq!(out.code, 0, "{line:?}: {}", out.stderr);
            out.stdout
        };
        assert_eq!(said("1001"), said("stu-a"), "{command}");
        assert_eq!(said("p-zzzzzzzzza"), said("stu-a"), "{command}");
    }
    // Without a slug a pupil is shown by the key.
    seven.change(|state| {
        let slot = fake_slot("student", "p-mmmmmmmmmb");
        state["objects"][slot]["fields"]["slug"] = Value::Null;
    });
    let roster = seven.run(&["roster"]).stdout;
    assert!(
        roster.starts_with("p-mmmmmmmmmb\tclass_slot=slot-1\t"),
        "{roster}"
    );
}

/// Rules 1 and 2 for writes: the same answers, and in the store the same
/// objects under the pupil's key.
fn alias_writes_land_under_the_key() {
    let six = Stage::class(6, &class::version_6());
    let seven = Stage::class(7, &class::version_7(class::version_6()));
    let mut lines = pupil_writes("stu-b", &six.file("form.md", "# form"));
    let register = [
        "student",
        "stu-b",
        "--name",
        "Renamed",
        "--class-slot",
        "slot-2",
    ];
    lines.push(register.map(str::to_owned).to_vec());
    for line in &lines {
        let (a, b) = (six.run_line(line), seven.run_line(line));
        assert_eq!(a.code, 0, "{line:?}: {} {}", a.stdout, a.stderr);
        assert_eq!(b.stdout, a.stdout, "{line:?}: {}", b.stderr);
        assert_eq!((b.code, b.stderr), (a.code, a.stderr), "{line:?}");
    }
    let plain = |stage: &Stage| -> BTreeMap<String, Value> {
        let store = stage.store();
        let objects = store["objects"].as_object().unwrap().iter();
        objects
            .map(|(slot, o)| {
                let mut fields = o["fields"].clone();
                fields.as_object_mut().unwrap().remove("updated_at");
                (slot.clone(), fields)
            })
            .collect()
    };
    let expected: BTreeMap<String, Value> = plain(&six)
        .into_iter()
        .map(|(slot, fields)| {
            let (ty, key) = slot.split_once('\t').unwrap();
            (fake_slot(ty, &class::rekey(key)), class::rekeyed(&fields))
        })
        .collect();
    assert_eq!(plain(&seven), expected);
    // Called by the key, the pupil keeps the old word.
    let by_key = [
        "student",
        "p-mmmmmmmmmb",
        "--name",
        "Renamed",
        "--class-slot",
        "slot-2",
    ];
    let answer =
        json!({"action": "register_student", "key": "stu-b", "outcome": "already_applied"});
    assert_eq!(seven.run(&by_key).json(), answer);
}

/// Rule 1, no row: `student_missing`, and nothing is written.
fn alias_missing() {
    let stage = Stage::class(7, &class::version_7(class::version_6()));
    let before = stage.store();
    for line in pupil_commands("stu-none", &stage.file("form.md", "# form")) {
        assert_refused(&stage.run_line(&line), &line, "student_missing");
    }
    assert_eq!(stage.store(), before);
}

/// Rule 1, more than one row: refused before anything is read or written.
fn alias_ambiguous() {
    let mut objects = class::version_7(class::version_6());
    objects.push(class::Object {
        ty: "student",
        key: "p-bbbbbbbbbb".to_owned(),
        fields: json!({"slug": "1001", "name": "Invented Other", "status": "active"}),
    });
    let stage = Stage::class(7, &objects);
    let before = stage.store();
    let mut lines = pupil_commands("1001", &stage.file("form.md", "# form"));
    lines.push(
        ["student", "1001", "--name", "X", "--status", "active"]
            .map(str::to_owned)
            .to_vec(),
    );
    for line in &lines {
        assert_refused(&stage.run_line(line), line, "student_ambiguous");
    }
    let out = stage.run(&["import", &registry_of(&stage, "1001")]);
    assert_eq!(out.code, 1, "{}", out.stderr);
    assert_eq!(
        out.json()["students"]["1001"]["refused"],
        4,
        "{}",
        out.stdout
    );
    assert_eq!(
        out.stderr.matches("student_ambiguous").count(),
        4,
        "{}",
        out.stderr
    );
    assert_eq!(stage.calls(), 0);
    assert_eq!(stage.store(), before);
}

/// Rule 1, any other refusal: passed on, never taken for version 6.
fn alias_other_refusal() {
    let stage = Stage::class(7, &class::version_7(class::version_6()));
    stage.change(|state| {
        state["alias_refusal"] = json!({"status": "refused", "code": "not_granted"});
    });
    let before = stage.store();
    let mut lines = pupil_commands("stu-a", &stage.file("form.md", "# form"));
    for word in ["stu-a", "stu-new"] {
        lines.push(
            ["student", word, "--name", "X", "--status", "active"]
                .map(str::to_owned)
                .to_vec(),
        );
    }
    for line in &lines {
        assert_refused(&stage.run_line(line), line, "not_granted");
    }
    assert_eq!(stage.calls(), 0);
    let roster = ["roster".to_owned()];
    assert_refused(&stage.run_line(&roster), &roster, "not_granted");
    let out = stage.run(&["import", &registry_of(&stage, "stu-new")]);
    assert_eq!(
        out.json()["students"]["stu-new"]["refused"],
        4,
        "{}",
        out.stdout
    );
    assert_eq!(stage.store(), before);
}

/// Rule 3: a new word makes one pupil with a key of its own, however often
/// and by however many runs it is given.
fn alias_new_pupil_once() {
    let stage = Stage::class(7, &class::version_7(class::version_6()));
    let register = [
        "student",
        "stu-n",
        "--name",
        "Invented Nu",
        "--status",
        "active",
    ];
    let answer =
        |outcome: &str| json!({"action": "register_student", "key": "stu-n", "outcome": outcome});
    assert_eq!(
        stage
            .run(&["student", "stu-n", "--name", "Invented Nu"])
            .error()["code"],
        "usage"
    );
    assert_eq!(stage.run(&register).json(), answer("applied"));
    assert_eq!(stage.run(&register).json(), answer("already_applied"));
    let known: Vec<&str> = class::PUPILS.iter().map(|(_, key)| *key).collect();
    let new: Vec<String> = stage
        .pupils()
        .into_iter()
        .filter(|key| !known.contains(&key.as_str()))
        .collect();
    let [key] = new.as_slice() else {
        panic!("{new:?}");
    };
    let letters = key.strip_prefix("p-").unwrap();
    assert_eq!(letters.len(), 10, "{key}");
    assert!(
        letters
            .chars()
            .all(|c| "abcdefghjkmnpqrstuvwxyz23456789".contains(c)),
        "{key}"
    );
    assert_eq!(stage.stored("student", key).unwrap()["slug"], "stu-n");
    // Known, the word changes that pupil.
    let renamed = ["student", "stu-n", "--name", "Invented Xi"];
    assert_eq!(stage.run(&renamed).json(), answer("applied"));
    assert_eq!(stage.stored("student", key).unwrap()["name"], "Invented Xi");
    assert_eq!(stage.pupils().len(), 4);

    // Another run registers the word between this one's search and its write.
    let stage = Stage::class(7, &class::version_7(class::version_6()));
    stage.change(|state| {
        state["arrives"] = json!({"slot": fake_slot("student", "p-other22222"),
            "fields": {"slug": "stu-n", "name": "Invented Nu", "status": "active"}});
    });
    assert_eq!(stage.run(&register).json(), answer("applied"));
    assert_eq!(stage.pupils().len(), 4, "{:?}", stage.pupils());
}

/// A number leads to one pupil: `student` gives it to no second one, neither
/// with `--student-id` nor as a word. On version 6 it is no name.
fn alias_number_of_another_pupil() {
    let register = |word: &str, number: Option<&str>| -> Vec<String> {
        let mut line = vec![
            "student",
            word,
            "--name",
            "Invented Nu",
            "--status",
            "active",
        ];
        line.extend(number.into_iter().flat_map(|n| ["--student-id", n]));
        line.into_iter().map(str::to_owned).collect()
    };
    let mut objects = class::version_7(class::version_6());
    // A word may look like a number, and a pupil may have no word.
    for (key, fields) in [
        (
            "p-dddddddddd",
            json!({"slug": "1077", "name": "Invented", "status": "active"}),
        ),
        (
            "p-eeeeeeeeee",
            json!({"student_id": "1088", "name": "Invented", "status": "active"}),
        ),
    ] {
        objects.push(class::Object {
            ty: "student",
            key: key.to_owned(),
            fields,
        });
    }
    let stage = Stage::class(7, &objects);
    let before = stage.store();
    for (word, number, field, given, other) in [
        ("stu-n", Some("1002"), "student_id", "1002", "stu-b"),
        ("stu-a", Some("1002"), "student_id", "1002", "stu-b"),
        ("stu-n", Some("1077"), "student_id", "1077", "1077"),
        ("stu-n", Some("1088"), "student_id", "1088", "p-eeeeeeeeee"),
        ("1002", None, "slug", "1002", "stu-b"),
        ("1002", Some("1002"), "slug", "1002", "stu-b"),
        ("1002", Some("1009"), "slug", "1002", "stu-b"),
        ("1088", None, "slug", "1088", "p-eeeeeeeeee"),
    ] {
        let line = register(word, number);
        let out = stage.run_line(&line);
        assert_refused(&out, &line, "student_known_already");
        let detail = format!("{given} already leads to another student in the store: {other}");
        assert_eq!(
            out.error(),
            json!({"code": "student_known_already", "field": field, "detail": detail})
        );
        assert_eq!(stage.store(), before, "{line:?}");
    }
    // A second number would tie the pupil to another one of the LMS, also one
    // that is free (R65).
    let line = register("stu-a", Some("1009"));
    let out = stage.run_line(&line);
    assert_refused(&out, &line, "student_known_already");
    assert_eq!(
        out.error(),
        json!({"code": "student_known_already", "field": "student_id",
            "detail": "stu-a already has another number in the store"})
    );
    assert_eq!(stage.store(), before);
    // Their own number, the first of a pupil who had none, and a word that is
    // their own number.
    for (word, number) in [("stu-b", "1002"), ("1077", "1009"), ("1010", "1010")] {
        for outcome in ["applied", "already_applied"] {
            let out = stage.run_line(&register(word, Some(number)));
            assert_eq!(
                out.json(),
                json!({"action": "register_student", "key": word, "outcome": outcome})
            );
        }
    }
    assert_eq!(stage.pupils().len(), 6);

    // Another run gives the number away between this one's search and its write.
    let stage = Stage::class(7, &class::version_7(class::version_6()));
    stage.change(|state| {
        state["arrives"] = json!({"slot": fake_slot("student", "p-other22222"),
            "fields": {"slug": "stu-m", "student_id": "1009", "name": "X", "status": "active"}});
    });
    for line in [register("stu-n", Some("1009")), register("1009", None)] {
        assert_refused(&stage.run_line(&line), &line, "student_known_already");
    }
    assert_eq!(stage.pupils().len(), 4);

    let six = Stage::class(6, &class::version_6());
    for (word, number) in [
        ("stu-n", Some("1002")),
        ("1002", None),
        ("stu-a", Some("1009")),
    ] {
        assert_eq!(
            six.run_line(&register(word, number)).json(),
            json!({"action": "register_student", "key": word, "outcome": "applied"})
        );
        // One question a run, as before.
        let asked = fs::read_to_string(six.dir.join("asked")).unwrap();
        assert_eq!(asked.lines().last(), Some(word), "{asked}");
    }
    let asked = fs::read_to_string(six.dir.join("asked")).unwrap();
    assert_eq!(asked, "stu-n\n1002\nstu-a\n");
}

/// The same for the rows of `import`: nothing of the new pupil is written, and
/// nothing goes to the pupil whose number a row has for its word.
fn alias_import_of_a_known_number() {
    let stage = Stage::class(7, &class::version_7(class::version_6()));
    let before = stage.store();
    let directory = registry_of(&stage, "stu-n");
    fs::write(
        Path::new(&directory).join("students/REGISTRY.md"),
        "| Slug | Student Name | studentId | Status |\n|---|---|---|---|\n| stu-n | Invented Nu | 1002 | active |\n",
    )
    .unwrap();
    let out = stage.run(&["import", &directory]);
    assert_eq!(out.code, 1, "{}", out.stderr);
    assert_eq!(out.json()["students"]["stu-n"]["refused"], 4);
    assert!(
        out.stderr.contains("student_known_already"),
        "{}",
        out.stderr
    );
    assert_eq!(stage.store(), before);

    // A row that gives a pupil a second number writes nothing of that row.
    let stage = Stage::class(7, &class::version_7(class::version_6()));
    let before = stage.store();
    let directory = registry_of(&stage, "stu-a");
    fs::write(
        Path::new(&directory).join("students/REGISTRY.md"),
        "| Slug | Student Name | studentId | Status |\n|---|---|---|---|\n| stu-a | Invented Nu | 1009 | active |\n",
    )
    .unwrap();
    let out = stage.run(&["import", &directory]);
    assert_eq!(out.code, 1, "{}", out.stderr);
    assert!(
        out.stderr.contains("student_known_already"),
        "{}",
        out.stderr
    );
    assert_eq!(stage.store(), before);

    let stage = Stage::class(7, &class::version_7(class::version_6()));
    let out = stage.run(&["import", &registry_of(&stage, "1002")]);
    assert_eq!(out.code, 1, "{}", out.stderr);
    assert_eq!(out.json()["students"], json!({}));
    assert_eq!(
        out.json()["parse"][0],
        json!({"path": "students/REGISTRY.md", "line": 3,
            "reason": "the slug 1002 is the number of another student"})
    );
    assert_eq!(stage.store(), before);
}

/// Rule 3 for `import`: what follows the row goes under the new key, a second
/// run changes nothing, and nothing is left of a pupil the store refused.
fn alias_import_of_a_new_class_twice() {
    let stage = Stage::class(7, &[]);
    let directory = registry_of(&stage, "stu-n");
    let counts = |created: u64, already: u64| json!({"created": created, "already_applied": already, "refused": 0, "staging_lines": 0});
    let out = stage.run(&["import", &directory]);
    assert_eq!(out.code, 0, "{} {}", out.stdout, out.stderr);
    assert_eq!(out.json()["students"]["stu-n"], counts(4, 0));
    let before = stage.store();
    let key = stage.pupils().pop().unwrap();
    assert!(key.starts_with("p-"), "{key}");
    let note = stage
        .stored("lesson_note", &format!("{key}|2040-01-04"))
        .unwrap();
    assert_eq!(note["student"], id("student", &key));
    let out = stage.run(&["import", &directory]);
    assert_eq!(out.json()["students"]["stu-n"], counts(0, 4));
    assert_eq!(stage.store(), before);
}

/// Rule 4: a reading of the copy tool counts nowhere, and `show` has it.
fn copied_observations_left_out() {
    let plain = Stage::class(7, &class::version_7(class::version_6()));
    let mut objects = class::version_7(class::version_6());
    objects.push(class::copied());
    let stage = Stage::class(7, &objects);
    for line in class::reads(&class::version_6()) {
        let (a, b) = (plain.run_line(&line), stage.run_line(&line));
        assert_eq!((b.code, b.stdout), (a.code, a.stdout), "{line:?}");
    }
    let close = [
        "day-close".to_owned(),
        class::DAY.to_owned(),
        "stu-b".to_owned(),
    ];
    assert_refused(&stage.run_line(&close), &close, "nothing_read");
    let shown = stage.run(&["show", "observation", class::COPIED]);
    assert_eq!(shown.code, 0, "{}", shown.stderr);
    assert!(
        shown
            .stdout
            .starts_with(&format!("observation {}\n", class::COPIED))
    );
    assert!(
        shown.stdout.contains("\nstudent: stu-b\n"),
        "{}",
        shown.stdout
    );
    assert!(shown.stdout.contains("copied reading"), "{}", shown.stdout);

    // Version 6 stays as it is, whatever tool an observation names.
    let mut old = class::version_6();
    let mut same = class::copied();
    same.key = class::COPIED.to_owned();
    same.fields["student"] = id("student", "stu-b");
    old.push(same);
    let brief = Stage::class(6, &old).run(&["brief", "stu-b"]).stdout;
    assert!(brief.contains("copied reading"), "{brief}");
}

// ---------------------------------------------------------------- M3 tests

/// Point 1: each import row is settled right before its first write, and when
/// registration is refused nothing of that row is written and all its items
/// are counted as refused.
fn m3_import_settles_each_row_at_first_write() {
    // Case A: row 1 creates `stu-b` with studentId `777`, row 2 has slug `777`.
    let stage = Stage::class(7, &[]);
    let registry = "\
| Slug | Student Name | studentId | Status |
|---|---|---|---|
| stu-b | Invented B | 777 | active |
| 777 | Invented Other | - | active |
";
    let dir = stage.workspace(&[
        ("students/REGISTRY.md", registry),
        ("students/stu-b/CONTEXT.md", "## Current Surface\n- b surface\n"),
        (
            "students/stu-b/textbook-ledger.md",
            "| bookNo | Book Name | Provenance | Status |\n|---|---|---|---|\n| 11 | Book B | planned | ACTIVE |\n",
        ),
        (
            "students/stu-b/profile.md",
            "| ID | Status | Summary | Provenance |\n|---|---|---|---|\n| R-20400101-BBB | OPEN | rem b | planned |\n",
        ),
        ("students/stu-b/progress-log.md", "## 2040-01-04 b\nnote b\n"),
        ("students/777/CONTEXT.md", "## Current Surface\n- other surface\n"),
        (
            "students/777/textbook-ledger.md",
            "| bookNo | Book Name | Provenance | Status |\n|---|---|---|---|\n| 22 | Book Other | planned | ACTIVE |\n",
        ),
        (
            "students/777/profile.md",
            "| ID | Status | Summary | Provenance |\n|---|---|---|---|\n| R-20400102-OTH | OPEN | rem other | planned |\n",
        ),
        ("students/777/progress-log.md", "## 2040-01-05 other\nnote other\n"),
    ]);
    let out = stage.run(&["import", dir.to_str().unwrap()]);
    assert_eq!(out.code, 1, "{} {}", out.stdout, out.stderr);
    let report = out.json();
    assert_eq!(report["students"]["stu-b"]["created"], 6, "{report}");
    assert_eq!(report["students"]["stu-b"]["refused"], 0, "{report}");
    assert_eq!(report["students"]["777"]["created"], 0, "{report}");
    assert_eq!(report["students"]["777"]["refused"], 6, "{report}");
    assert_eq!(
        out.stderr.matches("student_known_already").count(),
        6,
        "{}",
        out.stderr
    );
    let pupils = stage.pupils();
    assert_eq!(pupils.len(), 1, "{pupils:?}");
    let b_key = &pupils[0];
    assert_eq!(
        stage.stored("student", b_key).unwrap()["surface"],
        "- b surface"
    );
    assert!(
        stage
            .stored("textbook_binding", &format!("{b_key}|22"))
            .is_none()
    );
    assert!(stage.stored("reminder", "R-20400102-OTH").is_none());
    assert!(
        stage
            .stored("lesson_note", &format!("{b_key}|2040-01-05"))
            .is_none()
    );
    assert_eq!(
        stage.stored("student", b_key).unwrap()["memory_as_of"],
        "2040-01-04"
    );

    // Case B: two rows share one studentId `777`, and row 2 already exists.
    let stage = Stage::class(
        7,
        &[class::Object {
            ty: "student",
            key: "p-existing22".to_owned(),
            fields: json!({"slug": "stu-c", "name": "Old C", "status": "active", "surface": "- keep"}),
        }],
    );
    let registry = "\
| Slug | Student Name | studentId | Status |
|---|---|---|---|
| stu-a | Invented A | 777 | active |
| stu-c | Invented C | 777 | active |
";
    let dir = stage.workspace(&[
        ("students/REGISTRY.md", registry),
        ("students/stu-a/progress-log.md", "## 2040-01-04 a\nnote a\n"),
        ("students/stu-c/CONTEXT.md", "## Current Surface\n- bad surface\n"),
        (
            "students/stu-c/textbook-ledger.md",
            "| bookNo | Book Name | Provenance | Status |\n|---|---|---|---|\n| 33 | Bad Book | planned | ACTIVE |\n",
        ),
        (
            "students/stu-c/profile.md",
            "| ID | Status | Summary | Provenance |\n|---|---|---|---|\n| R-20400103-BAD | OPEN | rem bad | planned |\n",
        ),
        ("students/stu-c/progress-log.md", "## 2040-01-05 bad\nnote bad\n"),
    ]);
    let out = stage.run(&["import", dir.to_str().unwrap()]);
    assert_eq!(out.code, 1, "{} {}", out.stdout, out.stderr);
    let report = out.json();
    assert_eq!(report["students"]["stu-c"]["created"], 0, "{report}");
    assert_eq!(report["students"]["stu-c"]["refused"], 6, "{report}");
    assert_eq!(
        stage.stored("student", "p-existing22").unwrap()["surface"],
        "- keep"
    );
    assert!(
        stage
            .stored("textbook_binding", "p-existing22|33")
            .is_none()
    );
    assert!(stage.stored("reminder", "R-20400103-BAD").is_none());
    assert!(
        stage
            .stored("lesson_note", "p-existing22|2040-01-05")
            .is_none()
    );
}

/// Point 2: if the store version flips under a running import, the run stops
/// with `store_changed` (exit 3) before registering the next pupil.
fn m3_store_changed_stops_run() {
    for (from, to) in [(6u64, 7u64), (7u64, 6u64)] {
        let stage = Stage::class(from, &[]);
        stage.change(|s| s["flip_version_to"] = json!(to));
        let registry = "\
| Slug | Student Name | Status |
|---|---|---|
| stu-a | Invented A | active |
| stu-b | Invented B | active |
";
        let dir = stage.workspace(&[
            ("students/REGISTRY.md", registry),
            ("students/stu-a/progress-log.md", "## 2040-01-04 a\nread\n"),
            ("students/stu-b/progress-log.md", "## 2040-01-04 b\nread\n"),
        ]);
        let out = stage.run(&["import", dir.to_str().unwrap()]);
        assert_eq!(
            out.code, 3,
            "{from}->{to}: stdout={} stderr={}",
            out.stdout, out.stderr
        );
        assert_eq!(out.error()["code"], "store_changed", "{from}->{to}");
        let registered: Vec<String> = stage
            .store()
            .get("applied")
            .unwrap()
            .as_array()
            .unwrap()
            .iter()
            .filter(|a| a["action"] == "register_student")
            .map(|a| a["key"].as_str().unwrap().to_owned())
            .collect();
        assert_eq!(registered.len(), 1, "{from}->{to}: {registered:?}");
    }
}

/// Point 3: on version 7 the request id of a new pupil depends on the word
/// alone; on `request_id_reused` the run reads again and updates the pupil.
fn m3_new_pupil_request_id_and_race() {
    let apply_rid = |stage: &Stage| -> String {
        let count: usize = fs::read_to_string(stage.dir.join("count"))
            .unwrap()
            .trim()
            .parse()
            .unwrap();
        for n in 1..=count {
            let args = fs::read_to_string(stage.dir.join(format!("call{n}.args"))).unwrap();
            if args.contains("apply") {
                let body: Value = serde_json::from_slice(
                    &fs::read(stage.dir.join(format!("call{n}.stdin"))).unwrap(),
                )
                .unwrap();
                if body["action_type"] == "register_student" {
                    return body["request_id"].as_str().unwrap().to_owned();
                }
            }
        }
        panic!("no register_student apply call found");
    };
    let a = Stage::class(7, &[]);
    assert_eq!(
        a.run(&["student", "stu-n", "--name", "Alice", "--status", "active"])
            .code,
        0
    );
    let b = Stage::class(7, &[]);
    assert_eq!(
        b.run(&["student", "stu-n", "--name", "Bob", "--status", "active"])
            .code,
        0
    );
    let (rid_a, rid_b) = (apply_rid(&a), apply_rid(&b));
    assert_eq!(
        rid_a, rid_b,
        "v7 new pupil request_id must depend only on word"
    );

    let a6 = Stage::class(6, &[]);
    assert_eq!(
        a6.run(&["student", "stu-n", "--name", "Alice", "--status", "active"])
            .code,
        0
    );
    let b6 = Stage::class(6, &[]);
    assert_eq!(
        b6.run(&["student", "stu-n", "--name", "Bob", "--status", "active"])
            .code,
        0
    );
    assert_ne!(
        apply_rid(&a6),
        apply_rid(&b6),
        "v6 keeps value-based request ids"
    );

    // Race: another run creates `p-other22222` (name Alice) using the same rid.
    let c = Stage::class(7, &[]);
    c.change(|s| {
        s["arrives_on_apply"] = json!({
            "slot": fake_slot("student", "p-other22222"),
            "fields": {"slug": "stu-n", "name": "Alice", "status": "active"},
            "params": {"student": id("student", "p-other22222"), "slug": "stu-n", "name": "Alice", "status": "active"}
        });
    });
    let out = c.run(&["student", "stu-n", "--name", "Bob", "--status", "active"]);
    assert_eq!(out.code, 0, "{} {}", out.stdout, out.stderr);
    assert_eq!(c.pupils(), vec!["p-other22222"]);
    assert_eq!(c.stored("student", "p-other22222").unwrap()["name"], "Bob");
}

/// Point 4: a pupil's word is their slug only when it leads to them alone;
/// else their key everywhere. `student_ambiguous` names the keys found.
fn m3_unique_word_or_key_and_six_pupils() {
    // Subtest A: two pupils share slug `dup`.
    let make_pupil = |key: &str, slug: &str, rem: &str, note: &str| {
        let who = id("student", key);
        vec![
            class::Object {
                ty: "student",
                key: key.to_owned(),
                fields: json!({"slug": slug, "name": format!("Name {key}"), "status": "active", "class_slot": "slot-1"}),
            },
            class::Object {
                ty: "reminder",
                key: rem.to_owned(),
                fields: json!({"student": who, "text": format!("notice {key}"), "due": "2040-01-04", "provenance": "planned", "kind": "parent_notice", "status": "open"}),
            },
            class::Object {
                ty: "lesson_note",
                key: format!("{key}|2040-01-04"),
                fields: json!({"student": who, "lesson_date": "2040-01-04", "provenance": "local_state", "text": note}),
            },
        ]
    };
    let mut objects = Vec::new();
    objects.extend(make_pupil("p-aaaa111111", "dup", "r-a", "note for a"));
    objects.extend(make_pupil("p-bbbb222222", "dup", "r-b", "note for b"));
    let stage = Stage::class(7, &objects);

    let cs = stage.run(&["class-start", class::DAY, "p-aaaa111111", "p-bbbb222222"]);
    assert_eq!(cs.code, 0, "{}", cs.stderr);
    assert!(cs.stdout.contains("### p-aaaa111111 ("), "{}", cs.stdout);
    assert!(cs.stdout.contains("### p-bbbb222222 ("), "{}", cs.stdout);
    assert!(cs.stdout.contains("r-a"), "{}", cs.stdout);
    assert!(cs.stdout.contains("r-b"), "{}", cs.stdout);

    let brief_a = stage.run(&["brief", "p-aaaa111111"]);
    assert_eq!(brief_a.code, 0, "{}", brief_a.stderr);
    assert!(
        brief_a.stdout.contains("slug: p-aaaa111111\n"),
        "{}",
        brief_a.stdout
    );
    assert!(brief_a.stdout.contains("r-a"), "{}", brief_a.stdout);
    assert!(!brief_a.stdout.contains("r-b"), "{}", brief_a.stdout);

    let due_a = stage.run(&["due", "p-aaaa111111", class::DAY]);
    assert_eq!(due_a.code, 0, "{}", due_a.stderr);
    assert_eq!(due_a.json()["student"], "p-aaaa111111");
    let due_json = due_a.json();
    let ids: Vec<&str> = due_json["due_notices"]
        .as_array()
        .unwrap()
        .iter()
        .map(|n| n["id"].as_str().unwrap())
        .collect();
    assert_eq!(ids, vec!["r-a"], "{ids:?}");

    let roster = stage.run(&["roster"]);
    assert_eq!(roster.code, 0, "{}", roster.stderr);
    assert!(
        roster.stdout.contains("p-aaaa111111\t"),
        "{}",
        roster.stdout
    );
    assert!(
        roster.stdout.contains("p-bbbb222222\t"),
        "{}",
        roster.stdout
    );

    let dc = stage.run(&["day-close", "2040-01-04", "p-aaaa111111", "p-bbbb222222"]);
    assert_eq!(dc.code, 0, "{} {}", dc.stdout, dc.stderr);

    let amb = stage.run(&["brief", "dup"]);
    assert_eq!(amb.code, 2);
    assert_eq!(amb.error()["code"], "student_ambiguous");
    let err = amb.error();
    let detail = err["detail"].as_str().unwrap();
    assert!(
        detail.contains("p-aaaa111111") && detail.contains("p-bbbb222222"),
        "{detail}"
    );

    // Subtest B: one pupil's slug is another's number -> class-start --slot goes on.
    let objects = vec![
        class::Object {
            ty: "student",
            key: "p-coll111111".to_owned(),
            fields: json!({"slug": "1002", "name": "Coll", "status": "active", "class_slot": "slot-1"}),
        },
        class::Object {
            ty: "student",
            key: "p-num2222222".to_owned(),
            fields: json!({"slug": "stu-2", "student_id": "1002", "name": "Num2", "status": "active", "class_slot": "slot-1"}),
        },
    ];
    let stage = Stage::class(7, &objects);
    let cs = stage.run(&["class-start", class::DAY, "--slot", "slot-1"]);
    assert_eq!(cs.code, 0, "{}", cs.stderr);
    assert!(cs.stdout.contains("### p-coll111111 ("), "{}", cs.stdout);
    assert!(cs.stdout.contains("### stu-2 ("), "{}", cs.stdout);
}

/// Measure store questions asked by `class-start` for six pupils.
fn m3_measure_six_pupils() {
    let six_pupils: Vec<class::Object> = (1..=6)
        .map(|i| class::Object {
            ty: "student",
            key: format!("p-six000000{i}"),
            fields: json!({"slug": format!("stu-{i}"), "name": format!("S{i}"), "status": "active", "class_slot": "slot-1"}),
        })
        .collect();
    let measure = |label: &str, args: &[&str]| {
        let s = Stage::class(7, &six_pupils);
        let out = s.run(args);
        assert_eq!(out.code, 0, "{label}: {}", out.stderr);
        let asked = fs::read_to_string(s.dir.join("asked"))
            .unwrap_or_default()
            .lines()
            .count();
        let count: usize = fs::read_to_string(s.dir.join("count"))
            .unwrap_or_default()
            .trim()
            .parse()
            .unwrap_or(0);
        let mut student_searches = 0usize;
        for n in 1..=count {
            let ca = fs::read_to_string(s.dir.join(format!("call{n}.args"))).unwrap_or_default();
            if ca.lines().last() == Some("search") {
                let body: Value = serde_json::from_slice(
                    &fs::read(s.dir.join(format!("call{n}.stdin"))).unwrap(),
                )
                .unwrap();
                if body["object_type"] == "student" {
                    student_searches += 1;
                }
            }
        }
        eprintln!(
            "MEASURE {label}: alias={asked}, student_search={student_searches}, engine_calls={count}"
        );
    };
    measure(
        "6-slugs",
        &[
            "class-start",
            class::DAY,
            "stu-1",
            "stu-2",
            "stu-3",
            "stu-4",
            "stu-5",
            "stu-6",
        ],
    );
    measure(
        "6-keys",
        &[
            "class-start",
            class::DAY,
            "p-six0000001",
            "p-six0000002",
            "p-six0000003",
            "p-six0000004",
            "p-six0000005",
            "p-six0000006",
        ],
    );
    measure("6-slot", &["class-start", class::DAY, "--slot", "slot-1"]);
}

/// Point 5: repeating registration with an unchanged number shared since v6
/// succeeds; changing to another pupil's number is still refused.
fn m3_unchanged_number_allowed() {
    let mut objects = class::version_7(class::version_6());
    for (key, slug) in [("p-xxxx111111", "stu-x"), ("p-yyyy222222", "stu-y")] {
        objects.push(class::Object {
            ty: "student",
            key: key.to_owned(),
            fields: json!({"slug": slug, "name": "Invented X", "status": "active", "student_id": "1009"}),
        });
    }
    let stage = Stage::class(7, &objects);
    let same = stage.run(&[
        "student",
        "stu-x",
        "--name",
        "Invented X",
        "--status",
        "active",
        "--student-id",
        "1009",
    ]);
    assert_eq!(same.code, 0, "{}", same.stderr);
    assert_eq!(same.json()["outcome"], "already_applied");

    let rename = stage.run(&[
        "student",
        "stu-x",
        "--name",
        "Renamed X",
        "--status",
        "active",
        "--student-id",
        "1009",
    ]);
    assert_eq!(rename.code, 0, "{}", rename.stderr);
    assert_eq!(rename.json()["outcome"], "applied");

    let change_num = stage.run(&[
        "student",
        "stu-x",
        "--name",
        "Renamed X",
        "--status",
        "active",
        "--student-id",
        "1002",
    ]);
    assert_eq!(change_num.code, 2, "{}", change_num.stdout);
    assert_eq!(change_num.error()["code"], "student_known_already");
}

/// Point 6: on a version 7 store without `sql_student_by_alias`,
/// `unknown_function` is refused (exit 3), never taken for version 6.
fn m3_v7_unknown_function_refused() {
    let stage = Stage::class(7, &class::version_7(class::version_6()));
    stage.change(|s| s["alias_refusal"] = unknown_function());
    let before = stage.store();
    let out = stage.run(&["student", "stu-new", "--name", "X", "--status", "active"]);
    assert_eq!(out.code, 3, "stdout={} stderr={}", out.stdout, out.stderr);
    assert_eq!(stage.store(), before);
    let brief = stage.run(&["brief", "stu-a"]);
    assert_eq!(
        brief.code, 3,
        "stdout={} stderr={}",
        brief.stdout, brief.stderr
    );
}

// ---------------------------------------------------------------- M5 tests

/// Finding 1: `student <key>` never writes the key as the pupil's stored slug;
/// it sends the stored slug letter for letter, shared or not, so `note` with
/// the shared word remains ambiguous.
fn m5_student_keeps_stored_slug() {
    let objects = vec![
        class::Object {
            ty: "student",
            key: "p-aaaa111111".to_owned(),
            fields: json!({"slug": "dup", "name": "Invented A", "status": "active"}),
        },
        class::Object {
            ty: "student",
            key: "p-bbbb222222".to_owned(),
            fields: json!({"slug": "dup", "name": "Invented B", "status": "active"}),
        },
    ];
    let stage = Stage::class(7, &objects);
    let rename = ["student", "p-aaaa111111", "--name", "Renamed A"];
    let out = stage.run(&rename);
    assert_eq!(out.code, 0, "{} {}", out.stdout, out.stderr);
    assert_eq!(
        stage.stored("student", "p-aaaa111111").unwrap()["name"],
        "Renamed A"
    );
    assert_eq!(
        stage.stored("student", "p-aaaa111111").unwrap()["slug"],
        "dup"
    );
    assert_eq!(
        stage.stored("student", "p-bbbb222222").unwrap()["slug"],
        "dup"
    );
    assert_eq!(
        stage.run(&rename).json()["outcome"],
        "already_applied",
        "repeating with stored slug must be already_applied"
    );

    let note = stage.run(&[
        "note",
        "dup",
        "2040-01-04",
        "--provenance",
        "local_state",
        "--text",
        "note text",
    ]);
    assert_eq!(
        note.code, 2,
        "stdout={} stderr={}",
        note.stdout, note.stderr
    );
    assert_eq!(note.error()["code"], "student_ambiguous");
    let err = note.error();
    let detail = err["detail"].as_str().unwrap();
    assert!(
        detail.contains("p-aaaa111111") && detail.contains("p-bbbb222222"),
        "{detail}"
    );
    assert!(
        stage
            .stored("lesson_note", "p-aaaa111111|2040-01-04")
            .is_none()
    );
    assert!(
        stage
            .stored("lesson_note", "p-bbbb222222|2040-01-04")
            .is_none()
    );

    // An empty stored slug also stays empty rather than becoming the key.
    let empty_slug = Stage::class(
        7,
        &[class::Object {
            ty: "student",
            key: "p-empty11111".to_owned(),
            fields: json!({"slug": "", "name": "Old", "status": "active"}),
        }],
    );
    let out = empty_slug.run(&["student", "p-empty11111", "--name", "New"]);
    assert_eq!(out.code, 0, "{} {}", out.stdout, out.stderr);
    assert_eq!(
        empty_slug.stored("student", "p-empty11111").unwrap()["slug"],
        ""
    );
}

/// Finding 2: `import` checks the store schema version before looking up the
/// first pupil, so a store reverting from 7 to 6 between lookup and first row
/// ends with `store_changed` (exit 3) before writing anything.
fn m5_import_checks_version_before_first_lookup() {
    let stage = Stage::class(7, &[]);
    stage.change(|s| s["flip_version_after_alias"] = json!(6));
    let dir = stage.workspace(&[
        (
            "students/REGISTRY.md",
            "| Slug | Student Name | Status |\n|---|---|---|\n| stu-n | Invented N | active |\n",
        ),
        ("students/stu-n/progress-log.md", "## 2040-01-04 n\nread\n"),
    ]);
    let out = stage.run(&["import", dir.to_str().unwrap()]);
    assert_eq!(out.code, 3, "stdout={} stderr={}", out.stdout, out.stderr);
    assert_eq!(out.error()["code"], "store_changed");
    assert_eq!(stage.store()["applied"], json!([]));
    assert!(stage.pupils().is_empty());
}

/// Finding 4: when registration of a known pupil is refused, version 6 writes
/// the rest of the row as before; version 7 refuses the whole row.
fn m5_import_refused_registration_v6_vs_v7() {
    let too_long_name = "x".repeat(120);
    let registry = format!(
        "| Slug | Student Name | Status |\n|---|---|---|\n| stu-a | {too_long_name} | active |\n"
    );
    let files = [
        ("students/REGISTRY.md", registry.as_str()),
        (
            "students/stu-a/CONTEXT.md",
            "## Current Surface\n- updated\n",
        ),
        (
            "students/stu-a/textbook-ledger.md",
            "| bookNo | Book Name | Provenance | Status |\n|---|---|---|---|\n| 11 | Book A | planned | ACTIVE |\n",
        ),
        (
            "students/stu-a/profile.md",
            "| ID | Status | Summary | Provenance |\n|---|---|---|---|\n| R-20400101-AAA | OPEN | rem a | planned |\n",
        ),
        (
            "students/stu-a/progress-log.md",
            "## 2040-01-04 a\nnote a\n",
        ),
    ];

    // Version 6: known pupil `stu-a`, rest of the row is written.
    let v6 = Stage::class(
        6,
        &[class::Object {
            ty: "student",
            key: "stu-a".to_owned(),
            fields: json!({"slug": "stu-a", "name": "Old A", "status": "active", "surface": "- keep"}),
        }],
    );
    let dir6 = v6.workspace(&files);
    let out6 = v6.run(&["import", dir6.to_str().unwrap()]);
    assert_eq!(out6.code, 1, "v6: {} {}", out6.stdout, out6.stderr);
    let rep6 = out6.json();
    assert_eq!(rep6["students"]["stu-a"]["refused"], 1, "{rep6}");
    assert_eq!(rep6["students"]["stu-a"]["created"], 5, "{rep6}");
    assert_eq!(
        out6.stderr.matches("invalid_parameter").count(),
        1,
        "{}",
        out6.stderr
    );
    assert_eq!(v6.stored("student", "stu-a").unwrap()["name"], "Old A");
    assert_eq!(
        v6.stored("student", "stu-a").unwrap()["surface"],
        "- updated"
    );
    assert!(v6.stored("textbook_binding", "stu-a|11").is_some());
    assert!(v6.stored("reminder", "R-20400101-AAA").is_some());
    assert!(v6.stored("lesson_note", "stu-a|2040-01-04").is_some());
    assert_eq!(
        v6.stored("student", "stu-a").unwrap()["memory_as_of"],
        "2040-01-04"
    );

    // Version 7: same row for known pupil `stu-a`, whole row is refused.
    let v7 = Stage::class(
        7,
        &[class::Object {
            ty: "student",
            key: "p-aaaa111111".to_owned(),
            fields: json!({"slug": "stu-a", "name": "Old A", "status": "active", "surface": "- keep"}),
        }],
    );
    let dir7 = v7.workspace(&files);
    let out7 = v7.run(&["import", dir7.to_str().unwrap()]);
    assert_eq!(out7.code, 1, "v7: {} {}", out7.stdout, out7.stderr);
    let rep7 = out7.json();
    assert_eq!(rep7["students"]["stu-a"]["refused"], 6, "{rep7}");
    assert_eq!(rep7["students"]["stu-a"]["created"], 0, "{rep7}");
    assert_eq!(
        v7.stored("student", "p-aaaa111111").unwrap()["surface"],
        "- keep"
    );
    assert!(v7.stored("textbook_binding", "p-aaaa111111|11").is_none());
    assert!(v7.stored("reminder", "R-20400101-AAA").is_none());
    assert!(
        v7.stored("lesson_note", "p-aaaa111111|2040-01-04")
            .is_none()
    );
    assert!(
        v7.stored("student", "p-aaaa111111")
            .unwrap()
            .get("memory_as_of")
            .is_none()
    );
}

/// Finding 5: on `request_id_reused` for a new pupil, if nobody holds the word
/// yet, retry once with an id that also holds the new key; if somebody holds
/// it by then, take that pupil; never loop.
fn m5_new_pupil_request_id_reused_both_ways() {
    use sha2::{Digest, Sha256};
    let hash_id = |body: Value| -> String {
        let digest = Sha256::digest(body.to_string().as_bytes());
        let hex: String = digest.iter().map(|b| format!("{b:02x}")).collect();
        format!("eam-{}", &hex[..60])
    };
    let register_calls = |stage: &Stage| -> Vec<Value> {
        let count: usize = fs::read_to_string(stage.dir.join("count"))
            .unwrap_or_default()
            .trim()
            .parse()
            .unwrap_or(0);
        let mut calls = Vec::new();
        for n in 1..=count {
            let args = fs::read_to_string(stage.dir.join(format!("call{n}.args"))).unwrap();
            if args.contains("apply") {
                let body: Value = serde_json::from_slice(
                    &fs::read(stage.dir.join(format!("call{n}.stdin"))).unwrap(),
                )
                .unwrap();
                if body["action_type"] == "register_student" {
                    calls.push(body);
                }
            }
        }
        calls
    };

    let first_rid = hash_id(json!({"action": "register_student", "slug": "stu-n", "base": "new"}));

    // Way 1: nobody holds the word; first rid is already taken in replay table.
    let nobody = Stage::class(7, &[]);
    nobody.change(|s| {
        s["requests"] = json!({ first_rid.clone(): {"different": true} });
    });
    let out = nobody.run(&["student", "stu-n", "--name", "Bob", "--status", "active"]);
    assert_eq!(out.code, 0, "stdout={} stderr={}", out.stdout, out.stderr);
    let pupils = nobody.pupils();
    assert_eq!(pupils.len(), 1, "{pupils:?}");
    let key = &pupils[0];
    assert_eq!(nobody.stored("student", key).unwrap()["slug"], "stu-n");
    assert_eq!(nobody.stored("student", key).unwrap()["name"], "Bob");
    let calls = register_calls(&nobody);
    assert_eq!(calls.len(), 2, "{calls:?}");
    assert_eq!(calls[0]["request_id"], first_rid);
    let expected_retry =
        hash_id(json!({"action": "register_student", "slug": "stu-n", "key": key, "base": "new"}));
    assert_eq!(calls[1]["request_id"], expected_retry);
    assert_ne!(calls[1]["request_id"], calls[0]["request_id"]);

    // Way 2: somebody holds the word by the time we check again.
    let taken = Stage::class(7, &[]);
    taken.change(|s| {
        s["arrives_on_apply"] = json!({
            "slot": fake_slot("student", "p-other22222"),
            "fields": {"slug": "stu-n", "name": "Alice", "status": "active"},
            "params": {"student": id("student", "p-other22222"), "slug": "stu-n", "name": "Alice", "status": "active"}
        });
    });
    let out = taken.run(&["student", "stu-n", "--name", "Bob", "--status", "active"]);
    assert_eq!(out.code, 0, "stdout={} stderr={}", out.stdout, out.stderr);
    assert_eq!(taken.pupils(), vec!["p-other22222"]);
    assert_eq!(
        taken.stored("student", "p-other22222").unwrap()["name"],
        "Bob"
    );
    assert_eq!(register_calls(&taken).len(), 2);

    // Way 3: that one came with another number, which is not written over.
    let numbered = Stage::class(7, &[]);
    numbered.change(|s| {
        s["arrives_on_apply"] = json!({
            "slot": fake_slot("student", "p-other22222"),
            "fields": {"slug": "stu-n", "name": "Alice", "status": "active", "student_id": "1001"},
            "params": {"student": id("student", "p-other22222"), "slug": "stu-n", "name": "Alice", "status": "active", "student_id": "1001"}
        });
    });
    let out = numbered.run(&[
        "student",
        "stu-n",
        "--name",
        "Bob",
        "--status",
        "active",
        "--student-id",
        "1009",
    ]);
    assert_eq!(out.code, 2, "stdout={} stderr={}", out.stdout, out.stderr);
    assert_eq!(out.error()["code"], "student_known_already");
    let kept = numbered.stored("student", "p-other22222").unwrap();
    assert_eq!(
        (&kept["name"], &kept["student_id"]),
        (&json!("Alice"), &json!("1001"))
    );

    // No loop: if the retry also gets `request_id_reused`, stop after 2 calls.
    let looped = Stage::class(7, &[]);
    looped.change(|s| s["always_reuse_register"] = json!(true));
    let out = looped.run(&["student", "stu-n", "--name", "Bob", "--status", "active"]);
    assert_eq!(out.code, 2, "stdout={} stderr={}", out.stdout, out.stderr);
    assert_eq!(out.error()["code"], "request_id_reused");
    assert_eq!(register_calls(&looped).len(), 2);
    assert!(looped.pupils().is_empty());
}

/// Finding 6: a `describe` answer without `academy_memory` schema version is
/// refused as `engine_missing` (exit 3), never guessed to be version 6.
fn m5_describe_without_version_is_refused() {
    let stage = Stage::class(7, &[]);
    let before = stage.store();
    stage.change(|s| {
        s["describe_refusal"] = json!({"status": "ok", "result": {}});
    });
    let out = stage.run(&["student", "stu-n", "--name", "X", "--status", "active"]);
    assert_eq!(out.code, 3, "stdout={} stderr={}", out.stdout, out.stderr);
    assert_eq!(out.error()["code"], "engine_missing");
    assert_eq!(
        out.error()["detail"],
        "describe answer has no academy_memory schema version"
    );
    let after = stage.store();
    assert_eq!(after["objects"], before["objects"]);
    assert_eq!(after["applied"], before["applied"]);
}
