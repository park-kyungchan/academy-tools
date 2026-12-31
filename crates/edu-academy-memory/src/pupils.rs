//! A pupil's old word and the key the store has for them.
//!
//! Up to version 6 of the schema the word a pupil is called by is also their
//! key. From version 7 on the key is `p-` and ten letters without meaning, and
//! the word stands in `student.slug`. Every command keeps thinking in words:
//! the engine's requests are turned into keys here, its answers into words, so
//! no command can forget to. On a store of version 6 nothing is turned.
use serde_json::{Map, Value, json};
use std::collections::{BTreeMap, BTreeSet};
use std::io::Read;

use crate::Refusal;
use crate::engine::{Engine, Found, value};

/// The function that finds a pupil by the old word, the LMS number or the key.
const ALIAS: &str = "sql_student_by_alias";
/// The types whose key begins with the pupil's, before the first `|`.
const PUPIL_FIRST: [&str; 6] = [
    "textbook_binding",
    "observation",
    "lesson_note",
    "counseling",
    "inquiry",
    "assessment_grade",
];
/// The tool on the observations that the copy into version 7 read out of old
/// texts: nobody observed them on their day.
const COPY_TOOL: &str = "gang-a/copy";
/// The letters of a new key, as `modules/gang-a/contract/keys.ts` has them.
const LETTERS: &[u8; 31] = b"abcdefghjkmnpqrstuvwxyz23456789";

/// What one run of the command has learned of the store's pupils.
#[derive(Default)]
pub struct Pupils {
    /// The schema version the run began with; `None` until first seen.
    schema_version: Option<u64>,
    /// Whether the store has keys of its own; `None` until it was asked.
    keyed: Option<bool>,
    keys: BTreeMap<String, String>,
    words: BTreeMap<String, String>,
    /// Every pupil of the store is in `words`.
    all: bool,
}

impl Pupils {
    fn learn(&mut self, alias: &str, key: &str, word: &str) {
        self.keys.insert(alias.to_owned(), key.to_owned());
        self.keys.insert(word.to_owned(), key.to_owned());
        self.words.insert(key.to_owned(), word.to_owned());
    }
}

/// The non-empty slug of a pupil, if present.
fn slug_of(v: Option<&str>) -> Option<&str> {
    v.filter(|s| !s.is_empty())
}

/// `p-` and ten letters.
fn new_key() -> Result<String, Refusal> {
    let mut source = std::fs::File::open("/dev/urandom").map_err(|_| Refusal::no_key())?;
    let mut key = "p-".to_owned();
    while key.len() < 12 {
        let mut byte = [0u8; 1];
        source
            .read_exact(&mut byte)
            .map_err(|_| Refusal::no_key())?;
        // 256 is no multiple of 31: the bytes from 248 on would favour the
        // first letters.
        if byte[0] < 248 {
            key.push(char::from(LETTERS[usize::from(byte[0] % 31)]));
        }
    }
    Ok(key)
}

/// `value` with the pupil in every object id of it turned by `turn`.
fn turned(value: &Value, turn: &dyn Fn(&str) -> Result<String, Refusal>) -> Result<Value, Refusal> {
    match value {
        Value::Array(items) => items.iter().map(|v| turned(v, turn)).collect(),
        Value::Object(object) => {
            let member = |name: &str| object.get(name).and_then(Value::as_str);
            if let (Some(ty), Some(key)) = (member("object_type"), member("native_key")) {
                let mut id = object.clone();
                id.insert("native_key".to_owned(), json!(turned_key(ty, key, turn)?));
                return Ok(Value::Object(id));
            }
            object
                .iter()
                .map(|(name, v)| Ok((name.clone(), turned(v, turn)?)))
                .collect::<Result<Map<_, _>, _>>()
                .map(Value::Object)
        }
        other => Ok(other.clone()),
    }
}

/// The key of an object of the type with the pupil in it turned by `turn`.
fn turned_key(
    object_type: &str,
    key: &str,
    turn: &dyn Fn(&str) -> Result<String, Refusal>,
) -> Result<String, Refusal> {
    if object_type == "student" {
        return turn(key);
    }
    match key.split_once('|') {
        Some((pupil, rest)) if PUPIL_FIRST.contains(&object_type) => {
            Ok(format!("{}|{rest}", turn(pupil)?))
        }
        _ => Ok(key.to_owned()),
    }
}

impl Engine {
    /// Record the schema version on first sight and refuse `store_changed` if
    /// it differs from the version the run began with.
    pub(crate) fn check_schema_version(&self, version: u64) -> Result<(), Refusal> {
        let mut pupils = self.pupils.borrow_mut();
        match pupils.schema_version {
            None => {
                pupils.schema_version = Some(version);
                Ok(())
            }
            Some(initial) if initial == version => Ok(()),
            Some(initial) => Err(Refusal::store_changed(initial, version)),
        }
    }

    /// Ask the store's schema version anew (never cached).
    pub fn ask_version(&self) -> Result<u64, Refusal> {
        self.describe_schema_version()
    }

    /// The rows of `sql_student_by_alias`; `None` only on a store whose schema
    /// version is below 7. On version 7 or any other refusal, never take
    /// `unknown_function` for version 6.
    fn alias_rows(&self, alias: &str) -> Result<Option<Vec<Value>>, Refusal> {
        let answer = self.call_function(ALIAS, &json!({"alias": alias}));
        let rows = match answer {
            Ok(Value::Array(rows)) => Some(rows),
            Ok(_) => return Err(Refusal::engine_missing("the pupils' answer is not a list")),
            Err(refusal) if refusal.code == "unknown_function" => {
                let known_version = self.pupils.borrow().schema_version;
                let version = match known_version {
                    Some(v) => v,
                    None => self.ask_version()?,
                };
                if version >= 7 {
                    return Err(Refusal::engine_missing(
                        "store is version 7 but sql_student_by_alias is unknown",
                    ));
                }
                None
            }
            Err(refusal) => return Err(refusal),
        };
        self.pupils.borrow_mut().keyed = Some(rows.is_some());
        Ok(rows)
    }

    fn words_are_keys(&self) -> bool {
        self.pupils.borrow().keyed == Some(false)
    }

    /// Ask the store for a pupil, whatever this run learned before.
    /// A pupil's word is their slug only when that slug leads to them alone;
    /// else it is their key.
    fn ask_pupil(&self, alias: &str) -> Result<Option<String>, Refusal> {
        let Some(rows) = self.alias_rows(alias)? else {
            return Ok(Some(alias.to_owned()));
        };
        let row = match rows.as_slice() {
            [] => return Ok(None),
            [row] => row,
            _ => {
                let mut keys: Vec<String> = rows
                    .iter()
                    .filter_map(|r| r.get("key").and_then(Value::as_str).map(str::to_owned))
                    .collect();
                keys.sort();
                keys.dedup();
                return Err(Refusal::student_ambiguous(alias, &keys));
            }
        };
        let key = row
            .get("key")
            .and_then(Value::as_str)
            .ok_or_else(|| Refusal::engine_missing("the engine's pupil has no key"))?;
        let slug = slug_of(row.get("slug").and_then(Value::as_str));
        let shown = match slug {
            None => {
                self.pupils.borrow_mut().learn(alias, key, key);
                key.to_owned()
            }
            // A slug that was itself the question and gave one row is alone already.
            Some(s) if s == alias => {
                self.pupils.borrow_mut().learn(alias, key, s);
                s.to_owned()
            }
            Some(s) => {
                let (learned_all, cached) = {
                    let pupils = self.pupils.borrow();
                    let word = if pupils.all {
                        pupils.words.get(key).cloned()
                    } else {
                        None
                    };
                    (pupils.all, word)
                };
                let word = match cached {
                    Some(word) => word,
                    None if !learned_all => {
                        self.learn_all()?;
                        self.pupils
                            .borrow()
                            .words
                            .get(key)
                            .cloned()
                            .unwrap_or_else(|| key.to_owned())
                    }
                    None => match self.alias_rows(s)? {
                        Some(rows)
                            if rows.len() == 1
                                && rows[0].get("key").and_then(Value::as_str) == Some(key) =>
                        {
                            s.to_owned()
                        }
                        _ => key.to_owned(),
                    },
                };
                let mut pupils = self.pupils.borrow_mut();
                pupils.keys.insert(alias.to_owned(), key.to_owned());
                pupils.words.insert(key.to_owned(), word.clone());
                if word == s {
                    pupils.keys.insert(s.to_owned(), key.to_owned());
                } else {
                    pupils.keys.remove(s);
                }
                word
            }
        };
        Ok(Some(shown))
    }

    /// The word of the pupil that `alias` names, `None` when there is none.
    pub fn find_pupil(&self, alias: &str) -> Result<Option<String>, Refusal> {
        if self.words_are_keys() {
            return Ok(Some(alias.to_owned()));
        }
        let known = {
            let pupils = self.pupils.borrow();
            let key = pupils.keys.get(alias);
            key.and_then(|key| pupils.words.get(key)).cloned()
        };
        match known {
            Some(word) => Ok(Some(word)),
            None => self.ask_pupil(alias),
        }
    }

    /// The word of the pupil that `alias` names, or `student_missing`.
    pub fn pupil(&self, alias: &str) -> Result<String, Refusal> {
        self.find_pupil(alias)?
            .ok_or_else(|| Refusal::student_missing(alias))
    }

    /// The key of an object with the pupil in it by their word.
    pub fn key_in_words(&self, object_type: &str, key: &str) -> Result<String, Refusal> {
        turned_key(object_type, key, &|alias| self.pupil(alias))
    }

    /// The word of the pupil that `student <given>` changes, `None` when it
    /// makes a new one. Another pupil's number is refused: meant as a new
    /// word, it would write a second person over the first.
    pub fn registered(&self, given: &str) -> Result<Option<String>, Refusal> {
        let found = self.find_pupil(given)?;
        self.check_registered(given, found)
    }

    /// Same as `registered`, but always asks the store anew.
    pub fn registered_fresh(&self, given: &str) -> Result<Option<String>, Refusal> {
        let found = self.ask_pupil(given)?;
        self.check_registered(given, found)
    }

    fn check_registered(
        &self,
        given: &str,
        found: Option<String>,
    ) -> Result<Option<String>, Refusal> {
        if let Some(word) = &found
            && word != given
            && self.key_of(given)? != given
        {
            return Err(Refusal::student_known_already("slug", given, word));
        }
        Ok(found)
    }

    /// Whether the pupil of `word` may be written with `number`: from version
    /// 7 on both are names, and a name leads to one pupil. A number that is
    /// `stored` for them is never written over (R65 of the contract). A new
    /// pupil has their key by now (`enroll`).
    pub fn may_register(
        &self,
        word: &str,
        number: Option<&str>,
        stored: Option<&str>,
    ) -> Result<(), Refusal> {
        self.registered(word)?;
        let Some(number) = number.filter(|n| !self.words_are_keys() && Some(*n) != stored) else {
            return Ok(());
        };
        let own = self.key_of(word)?;
        for row in self.alias_rows(number)?.unwrap_or_default() {
            let key = row
                .get("key")
                .and_then(Value::as_str)
                .ok_or_else(|| Refusal::engine_missing("the engine's pupil has no key"))?;
            if key != own {
                let other = self.word_of(key)?;
                return Err(Refusal::student_known_already("student_id", number, &other));
            }
        }
        if stored.is_some() {
            return Err(Refusal::student_has_a_number(word));
        }
        Ok(())
    }

    /// Before a new pupil is written: the store is asked once more, and only
    /// one still unknown gets a key. Returns `true` when a new key was made.
    pub fn enroll(&self, word: &str) -> Result<bool, Refusal> {
        if !self.words_are_keys() && self.ask_pupil(word)?.is_none() {
            let key = new_key()?;
            self.pupils.borrow_mut().learn(word, &key, word);
            return Ok(true);
        }
        Ok(false)
    }

    /// Remember a newly generated key for `word` after a fresh lookup found
    /// nobody holding it yet.
    pub fn remember(&self, word: &str, key: &str) {
        self.pupils.borrow_mut().learn(word, key, word);
    }

    /// The store did not take the new pupil: nothing may be written under the
    /// key that was made for them.
    pub fn forget(&self, word: &str) {
        let mut pupils = self.pupils.borrow_mut();
        if let Some(key) = pupils.keys.remove(word) {
            pupils.words.remove(&key);
        }
    }

    pub fn key_of(&self, alias: &str) -> Result<String, Refusal> {
        self.pupil(alias)?;
        let pupils = self.pupils.borrow();
        // A store of version 6 taught nothing: there the word is the key.
        Ok(pupils.keys.get(alias).map_or(alias, String::as_str).into())
    }

    fn word_of(&self, key: &str) -> Result<String, Refusal> {
        let known = self.pupils.borrow().words.get(key).cloned();
        if let Some(word) = known {
            return Ok(word);
        }
        let asked = self.pupils.borrow().keyed.is_some();
        if self.words_are_keys() || (!asked && self.alias_rows(key)?.is_none()) {
            return Ok(key.to_owned());
        }
        self.learn_all()?;
        let pupils = self.pupils.borrow();
        Ok(pupils.words.get(key).map_or(key, String::as_str).into())
    }

    /// One search for the words of all pupils, instead of a question for each.
    /// A pupil's word is their slug only when it leads to them alone (not
    /// shared with any other pupil's key, slug or student_id); else their key.
    fn learn_all(&self) -> Result<(), Refusal> {
        if self.pupils.borrow().all {
            return Ok(());
        }
        let students = self.pages("student", &Value::Null)?;
        let mut owners: BTreeMap<String, BTreeSet<String>> = BTreeMap::new();
        let mut slugs: Vec<(String, Option<String>)> = Vec::with_capacity(students.len());
        for Found { key, fields } in students {
            let slug = slug_of(value(&fields, "slug").and_then(Value::as_str)).map(str::to_owned);
            let number =
                slug_of(value(&fields, "student_id").and_then(Value::as_str)).map(str::to_owned);
            owners.entry(key.clone()).or_default().insert(key.clone());
            if let Some(s) = &slug {
                owners.entry(s.clone()).or_default().insert(key.clone());
            }
            if let Some(n) = &number {
                owners.entry(n.clone()).or_default().insert(key.clone());
            }
            slugs.push((key, slug));
        }
        let mut pupils = self.pupils.borrow_mut();
        for (alias, set) in &owners {
            if set.len() == 1 {
                let only = set.iter().next().unwrap();
                pupils.keys.insert(alias.clone(), only.clone());
            } else {
                pupils.keys.remove(alias);
            }
        }
        for (key, slug) in slugs {
            let alone = slug.as_deref().filter(|s| {
                owners
                    .get(*s)
                    .is_some_and(|set| set.len() == 1 && set.contains(&key))
            });
            let shown = alone.unwrap_or(&key).to_owned();
            pupils.words.insert(key, shown);
        }
        pupils.all = true;
        Ok(())
    }

    /// A request as the store takes it.
    pub fn in_keys(&self, request: &Value) -> Result<Value, Refusal> {
        turned(request, &|alias| self.key_of(alias))
    }

    /// The fields of an answer as the commands read them.
    pub fn in_words(&self, fields: Map<String, Value>) -> Result<Map<String, Value>, Refusal> {
        if self.words_are_keys() {
            return Ok(fields);
        }
        match turned(&Value::Object(fields), &|key| self.word_of(key))? {
            Value::Object(fields) => Ok(fields),
            _ => Ok(Map::new()),
        }
    }

    /// The key of an answered object as the commands read it.
    pub fn answered_key(&self, object_type: &str, key: &str) -> Result<String, Refusal> {
        turned_key(object_type, key, &|key| self.word_of(key))
    }

    /// Whether the object is a reading of the copy tool, which no list shows.
    /// Only a store with keys of its own was made by that tool.
    pub fn is_copied(&self, object_type: &str, fields: &Map<String, Value>) -> bool {
        object_type == "observation"
            && self.pupils.borrow().keyed == Some(true)
            && value(fields, "tool").and_then(Value::as_str) == Some(COPY_TOOL)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_new_key_is_p_and_ten_letters() {
        let keys: Vec<String> = (0..200).map(|_| new_key().ok().unwrap()).collect();
        for key in &keys {
            let letters = key.strip_prefix("p-").unwrap().as_bytes();
            assert_eq!(letters.len(), 10, "{key}");
            assert!(letters.iter().all(|b| LETTERS.contains(b)), "{key}");
        }
        assert_eq!(
            keys.iter().collect::<std::collections::BTreeSet<_>>().len(),
            200
        );
    }

    #[test]
    fn only_the_pupil_of_a_key_is_turned() {
        let turn = |alias: &str| Ok(format!("<{alias}>"));
        let key = |ty: &str, key: &str| turned_key(ty, key, &turn).ok().unwrap();
        assert_eq!(key("student", "stu-a"), "<stu-a>");
        assert_eq!(key("inquiry", "stu-a|2040-01-05|1"), "<stu-a>|2040-01-05|1");
        assert_eq!(key("reminder", "stu-a"), "stu-a");
        assert_eq!(key("reminder", "stu-a|x"), "stu-a|x");
        assert_eq!(key("lesson_note", "no-date"), "no-date");
    }
}
