//! The schemas of the academy's stores; the tests check, install and read them with the pinned engine.

/// The schema `academy_read`: the captured records as a read-only store with
/// its views: the textbook records (`registered_book`, `section_attempt`) and
/// the lesson record (`lesson_record`, `lesson_day`). Its spool root is
/// `ACADEMY_READ_SPOOL_ROOT`.
pub const ACADEMY_READ_SCHEMA: &str = include_str!("../../../ontology/academy-read.schema.json");

/// The schema `academy_memory`: what the teacher and the agent know about each
/// student and as of when (`docs/academy-memory.md`). It is installed in the
/// host's store beside the domain `work`, whose namespace it declares; the
/// Academy's server stays the authority of the records it reads.
pub const ACADEMY_MEMORY_SCHEMA: &str =
    include_str!("../../../ontology/academy-memory.schema.json");

/// The spool root that `ACADEMY_READ_SCHEMA` names in its source globs.
pub const ACADEMY_READ_SPOOL_ROOT: &str = "/var/lib/academy-read/spool";
