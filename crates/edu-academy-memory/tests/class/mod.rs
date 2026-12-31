//! An invented class as version 6 holds it, the version 7 made from it, and
//! every command that names a pupil. Shared by `cli.rs` and `real_engine.rs`.
use serde_json::{Map, Value, json};

/// The old words and the keys of version 7. Their orders are opposite, so a
/// list sorted by the key shows.
pub const PUPILS: [(&str, &str); 3] = [
    ("stu-a", "p-zzzzzzzzza"),
    ("stu-b", "p-mmmmmmmmmb"),
    ("stu-c", "p-aaaaaaaaac"),
];
pub const DAY: &str = "2040-01-05";
/// The class's note by the copy tool, on a day nobody observed.
pub const COPIED: &str = "stu-b|copy|2040-01-05|abcdefghjk";

pub struct Object {
    pub ty: &'static str,
    pub key: String,
    pub fields: Value,
}

pub fn id(ty: &str, key: &str) -> Value {
    json!({"object_type": ty, "namespace": {"instance": "vps://palantirkc", "account": "root"}, "native_key": key})
}

/// `rekey` of `modules/gang-a/contract/keys.ts`.
pub fn rekey(old: &str) -> String {
    let (head, rest) = match old.split_once('|') {
        Some((head, rest)) => (head, Some(rest)),
        None => (old, None),
    };
    let Some((_, key)) = PUPILS.iter().find(|(word, _)| *word == head) else {
        return old.to_owned();
    };
    rest.map_or_else(|| (*key).to_owned(), |rest| format!("{key}|{rest}"))
}

/// The fields with every reference under the new keys; texts stay.
pub fn rekeyed(fields: &Value) -> Value {
    let turned: Map<String, Value> = fields
        .as_object()
        .unwrap()
        .iter()
        .map(|(name, v)| match v["native_key"].as_str() {
            Some(key) => (
                name.clone(),
                id(v["object_type"].as_str().unwrap(), &rekey(key)),
            ),
            None => (name.clone(), v.clone()),
        })
        .collect();
    Value::Object(turned)
}

pub fn version_7(objects: Vec<Object>) -> Vec<Object> {
    let turned = |o: Object| Object {
        ty: o.ty,
        key: rekey(&o.key),
        fields: rekeyed(&o.fields),
    };
    objects.into_iter().map(turned).collect()
}

/// What another object points to comes first.
pub fn version_6() -> Vec<Object> {
    let mut all = Vec::new();
    let mut add = |ty: &'static str, key: String, fields: Value| {
        all.push(Object { ty, key, fields });
    };
    for (n, (word, _)) in PUPILS.iter().enumerate() {
        let who = id("student", word);
        let number = 1001 + n;
        add(
            "student",
            (*word).to_owned(),
            json!({"slug": word, "name": format!("Invented {n}"), "student_id": number.to_string(),
                "status": if n == 1 { "onboarding" } else { "active" }, "class_slot": "slot-1",
                "surface": format!("- {word} works in one book"), "memory_as_of": "2040-01-04",
                "updated_at": "2040-01-04T12:00:00Z"}),
        );
        for (book, status) in [("12", "active"), ("7", "active"), ("99", "retired")] {
            add(
                "textbook_binding",
                format!("{word}|{book}"),
                json!({"student": who, "book_no": book, "course_key": format!("CK-{book}"),
                    "book_label": format!("Invented Book {book}"), "status": status,
                    "provenance": "server_observed"}),
            );
        }
        for (kind, date, summary) in [
            ("dailyrecord", "2040-01-04", "read; homework: pages 3 to 5"),
            ("dailytest", "2040-01-04", "8 of 10"),
            ("prestudy", DAY, "seen whole"),
        ] {
            // The second pupil has nothing of the day itself.
            if n == 1 && date == DAY {
                continue;
            }
            let at = format!("{date}T09:00:00Z");
            add(
                "observation",
                format!("{word}|{kind}|{date}|{at}"),
                json!({"student": who, "kind": kind, "lesson_date": date, "observed_at": at,
                    "summary": summary, "tool": "invented_tool", "record_id": "rec-1"}),
            );
        }
        add(
            "lesson_note",
            format!("{word}|2040-01-04"),
            json!({"student": who, "lesson_date": "2040-01-04", "provenance": "teacher_confirmed",
                "text": format!("An invented note of {word}.")}),
        );
        add(
            "counseling",
            format!("{word}|2040-01-03"),
            json!({"student": who, "date": "2040-01-03", "purpose": "invented purpose",
                "form": "# Invented form", "status": "prepared"}),
        );
        for (counter, topic, summary) in [
            (1, "schedule", "asks for another day"),
            (2, "materials", "call back 010-0000-0000"),
        ] {
            add(
                "inquiry",
                format!("{word}|2040-01-04|{counter}"),
                json!({"student": who, "received_on": "2040-01-04", "channel": "call",
                    "asker_role": "parent", "topic": topic, "summary": summary, "state": "open",
                    "counseling": id("counseling", &format!("{word}|2040-01-03"))}),
            );
        }
        add(
            "reminder",
            format!("r-{n}"),
            json!({"student": who, "text": "an invented notice", "due": "2040-01-04",
                "provenance": "planned", "kind": "parent_notice", "status": "open",
                "inquiry": id("inquiry", &format!("{word}|2040-01-04|1"))}),
        );
        for (test, score, written) in [
            ("9001", 80, None),
            ("9002", 60, Some(true)),
            ("9003", 70, Some(false)),
        ] {
            let mut fields = json!({"student": who, "ass_no": "11", "testing_no": test,
                "test_label": format!("Invented test {test}"), "taken_date": "2040-01-02",
                "server_score": score, "server_observed_at": "2040-01-02T08:00:00Z"});
            if let Some(written) = written {
                fields["written_items"] = json!(written);
            }
            if written == Some(true) {
                fields["written_request"] = json!("act-rq-00000000000000000000000000000001");
                fields["written_at"] = json!("2040-01-03T04:05:06Z");
            }
            add("assessment_grade", format!("{word}|11|{test}"), fields);
        }
    }
    add(
        "reminder",
        "r-class".to_owned(),
        json!({"text": "an invented class reminder", "provenance": "planned", "status": "open"}),
    );
    all
}

/// What the copy tool read out of an old text: here with the kind and the
/// words that would change every answer if it were taken for an observation.
pub fn copied() -> Object {
    Object {
        ty: "observation",
        key: rekey(COPIED),
        fields: json!({"student": id("student", &rekey("stu-b")), "kind": "dailyrecord",
            "lesson_date": DAY, "observed_at": "2040-01-05T00:00:00Z", "tool": "gang-a/copy",
            "record_id": "lesson_note", "summary": "copied reading; homework: page 99"}),
    }
}

fn args(line: &[&str]) -> Vec<String> {
    line.iter().map(|a| (*a).to_owned()).collect()
}

/// Every reading command, for each pupil and for the class.
pub fn reads(objects: &[Object]) -> Vec<Vec<String>> {
    let mut all = vec![
        args(&["roster"]),
        args(&["class-start", DAY, "--slot", "slot-1"]),
        args(&["class-start", DAY, "stu-c", "stu-a", "stu-b"]),
        args(&["inquiry", "list"]),
        args(&["inquiry", "list", "--state", "open"]),
        args(&["scan"]),
    ];
    for word in ["stu-a", "stu-b", "stu-c", "stu-none"] {
        for line in [
            vec!["brief", word],
            vec!["due", word, DAY],
            vec!["due", word, "2040-01-04"],
            vec!["grades", word],
            vec!["show", "student", word],
            vec!["class-start", DAY, "stu-a", word],
        ] {
            all.push(args(&line));
        }
        if word != "stu-none" {
            all.push(args(&["inquiry", "list", "--student", word]));
        }
    }
    all.extend(objects.iter().map(|o| args(&["show", o.ty, &o.key])));
    all
}
