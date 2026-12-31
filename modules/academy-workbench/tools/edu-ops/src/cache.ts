import { Database } from 'bun:sqlite';
import { spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import {
  chmodSync,
  closeSync,
  constants,
  fstatSync,
  fsyncSync,
  mkdirSync,
  openSync,
  renameSync,
  unlinkSync,
  writeSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import {
  parsePaperItems,
  toPaperItemRows,
  type AttemptItemResult,
  type AttemptItemRow,
  type AttemptItemSourceCall,
  type AttemptItemType,
  type PaperItemMeta,
  type PaperItemRow,
} from './attempt-items.ts';
import { ONT_BIN } from './runner.ts';
import {
  ACADEMY_READ_SCHEMA_VERSION,
  EXIT_REFUSED,
  EXIT_UNAVAILABLE,
  EduOpsError,
  type CacheTier,
} from './types.ts';

export const TIER0_FRESH_FOR_S = 31_536_000 as const; // 365 days
export const TIER1_FRESH_FOR_S = 2_592_000 as const; // 30 days
export const TIER2_FRESH_FOR_S = 600 as const; // 10 minutes (600s)

/** What a reader shows for an attempt whose day the LMS did not give (stored as '', which sorts after every day). */
export const UNKNOWN_TAKEN_DATE = 'day not known' as const;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
export const isKnownTakenDate = (v: string | null | undefined): v is string => typeof v === 'string' && ISO_DATE_RE.test(v);
export const formatTakenDate = (v: string | null | undefined): string => (isKnownTakenDate(v) ? v : UNKNOWN_TAKEN_DATE);

export const MAX_SPOOL_FILE_BYTES = 16 * 1024 * 1024; // 16 MiB (R9 / spec Cache bounds)
export const MAX_SPOOL_RECORDS = 50_000; // 50,000 records per ont index run

export type AcademyReadSource =
  | 'registered_book'
  | 'section_attempt'
  | 'lesson_record'
  | 'lesson_day'
  | 'textbook_unit_catalog'
  | 'item_bank_entry'
  | 'assessment_result'
  | 'alimtalk_dispatch'
  | 'cism_weekly_record'
  | 'prestudy_snapshot'
  | 'attendance_snapshot';

export const SOURCE_TIER: Readonly<Record<AcademyReadSource, CacheTier>> = Object.freeze({
  textbook_unit_catalog: 'tier0_immutable',
  item_bank_entry: 'tier0_immutable',
  registered_book: 'tier1_watermark',
  section_attempt: 'tier1_watermark',
  lesson_record: 'tier1_watermark',
  lesson_day: 'tier1_watermark',
  assessment_result: 'tier1_watermark',
  alimtalk_dispatch: 'tier1_watermark',
  cism_weekly_record: 'tier1_watermark',
  prestudy_snapshot: 'tier2_live',
  attendance_snapshot: 'tier2_live',
});

export interface CacheWatermarkRow {
  native_key: string;
  tier: CacheTier;
  entity_kind: string;
  scope_key: string;
  watermark_value: string;
  last_synced_at: string;
  record_count: number;
  source_sha256: string | null;
}

export interface StudentCacheBrief {
  student_id: string;
  books_count: number;
  sections_count: number;
  lesson_records_count: number;
  latest_lesson_date: string;
  assessments_count: number;
  latest_assessment_date: string;
  alimtalk_count: number;
  latest_alimtalk_date: string;
  prestudy_count: number;
}

export interface StudentWrongBankRow {
  taken_date: string;
  ass_no: string;
  testing_no: string;
  paper_no: string;
  paper_title: string;
  wrong_ordinals: string;
}

export interface StudentWrongItemRow {
  taken_date: string;
  ass_no: string;
  testing_no: string;
  paper_no: string;
  paper_title: string;
  ordinal: number;
  lecture_key: string | null;
  outer_lecture_key: string | null;
  pat_no: string | null;
  pat_name: string | null;
  item_type: AttemptItemType | null;
  difficulty: number | null;
  max_score: number | null;
  score: number | null;
  result: AttemptItemResult;
  source_call: AttemptItemSourceCall;
  observed_at: string;
  has_item_text: boolean;
}

/** A sitting whose results were not read still says which items the pupil met: those of its paper. */
export const RESULT_NOT_READ = 'result not read' as const;

/** One time a pupil met an item; `taken_date` null: the cache knows no day for the sitting. */
export interface PupilItemAttempt {
  lecture_key: string;
  result: AttemptItemResult | typeof RESULT_NOT_READ;
  taken_date: string | null;
}

export interface AlimtalkDedupRow {
  alim_key: string;
  report_seq: string;
  is_reserve: boolean;
  sent_datetime: string;
  status: string;
}

export interface ItemBankEntryRow {
  exam_no: string;
  cl1: string;
  cl2: string;
  cl3: string | null;
  cl4: string | null;
  type_code: string | null;
  type_name: string | null;
  difficulty: string | null;
  lecture_key: string | null;
  card_url: string | null;
  usage_count: number | null;
}

export interface ItemCardRow {
  lecture_key: string;
  variant: string;
  card_sha256: string;
  bytes: number;
  fetched_at: string;
  superseded_at: string | null;
}

export type ItemTagStatus = 'rule' | 'agent_read' | 'teacher_confirmed' | 'rejected' | 'unconfirmed';

export interface ItemTagRow {
  lecture_key: string;
  variant: string;
  card_sha256: string;
  tag: string;
  value: string;
  status: ItemTagStatus;
  method: string;
  method_version: string;
  evidence: string;
  verified_at: string;
}

export interface TextbookUnitCatalogRow {
  book_no: string;
  book_label: string;
  school_level: string;
  unit_code: string;
  unit_title: string;
  section_ordinal: number;
  section_kind: string | null;
  cl1: string | null;
  cl2: string | null;
  cl3: string | null;
  cl4: string | null;
}

export interface AssessmentResultRow {
  student_id: string;
  ass_no: string;
  test_gubun: string | null;
  testing_no: string;
  paper_no: string | null;
  paper_title: string;
  /** null: the LMS gave no day (stored as ''). */
  taken_date: string | null;
  score: number | null;
  correct_count: number | null;
  item_count: number | null;
  wrong_ordinals: string | null;
  teacher_id: string | null;
}

export interface AlimtalkDispatchRow {
  alim_key: string;
  student_id: string;
  report_seq: string | null;
  report_date: string;
  is_reserve: boolean;
  sent_datetime: string | null;
  status: string;
  template_kind: string | null;
  teacher_id: string | null;
}

export interface CismWeeklyRecordRow {
  teacher_id: string;
  month: string;
  week_index: string;
  lesson_date: string | null;
  entry_count: number;
  summary_sha256: string;
}

export interface PrestudySnapshotRow {
  student_id: string;
  prestudy_key: string;
  analysis_key: string | null;
  status: string;
  video_expired: boolean;
  has_ai_report: boolean;
  score: number | null;
  lesson_date: string | null;
  teacher_id: string | null;
}

export interface AttendanceSnapshotRow {
  student_id: string;
  lesson_date: string;
  attendance_code: string;
  attendance_label: string;
  group_label: string | null;
  teacher_id: string | null;
}

export interface LessonRecordRow {
  source_namespace: string;
  student_id: string;
  lesson_date: string;
  row_ordinal: number;
  course_id: string;
  course_label: string;
  membership_key: string;
  record_key: string | null;
  attendance: string;
  attendance_label: string;
  progress: string;
  homework: string;
  lesson_memo: string;
  daily_test_assessment: string;
  previous_homework_assessment: string;
  cut_fields: number;
}

export interface OntIndexRunner {
  indexSource(storeDir: string, source: AcademyReadSource): { exitCode: number; stderr: string };
  recordWatermark?(storeDir: string, watermark: CacheWatermarkRow): { exitCode: number; stderr: string };
}

export function createCliOntRunner(ontBin: string = ONT_BIN): OntIndexRunner {
  return {
    indexSource(storeDir, source) {
      const res = spawnSync(ontBin, ['--sql-store', storeDir, 'index', '--source', source], {
        encoding: 'utf8',
      });
      return { exitCode: res.status ?? 1, stderr: res.stderr ?? '' };
    },
    recordWatermark(storeDir, wm) {
      const payload = JSON.stringify({
        action_type: 'record_cache_watermark',
        request_id: `wm-${wm.tier}-${wm.entity_kind}-${Date.now()}`,
        parameters: {
          watermark: {
            object_type: 'cache_watermark',
            namespace: { instance: 'academy://read', account: 'teacher' },
            native_key: wm.native_key,
          },
          tier: wm.tier,
          entity_kind: wm.entity_kind,
          scope_key: wm.scope_key,
          watermark_value: wm.watermark_value,
          last_synced_at: wm.last_synced_at,
          record_count: wm.record_count,
          ...(wm.source_sha256 ? { source_sha256: wm.source_sha256 } : {}),
        },
      });
      const res = spawnSync(ontBin, ['--sql-store', storeDir, 'action', 'apply'], {
        input: payload,
        encoding: 'utf8',
      });
      return { exitCode: res.status ?? 1, stderr: res.stderr ?? '' };
    },
  };
}

export interface CacheStoreOptions {
  storeDir: string;
  spoolDir?: string;
  sqlitePath?: string;
  now?: () => number;
  tier2TtlMs?: number;
  ontRunner?: OntIndexRunner | null;
}

const SAFE_PARTITION_SEGMENT = /^[A-Za-z0-9._-]{1,120}$/;

function formatIsoTimestamp(ms: number): string {
  return new Date(ms).toISOString().slice(0, 19) + 'Z';
}

function sanitizePartitionName(raw: string): string {
  const normalized = raw.replace(/[^A-Za-z0-9._-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 120);
  if (!normalized || normalized === '.' || normalized === '..' || !SAFE_PARTITION_SEGMENT.test(normalized)) {
    return 'default';
  }
  return normalized;
}

/**
 * Atomic JSONL spool writer (`O_NOFOLLOW`, `0600`, `fsync` file + `rename` + `fsync` dir).
 * Satisfies R9 & Crash-Walk #4: partial writes never become visible to `ont index`.
 */
export function writeSpoolPartitionAtomic(
  spoolDir: string,
  source: AcademyReadSource,
  partitionName: string,
  records: readonly Record<string, unknown>[],
  observedAtIso: string,
): { path: string; sha256: string; byteLength: number; recordCount: number } {
  if (records.length > MAX_SPOOL_RECORDS) {
    throw new EduOpsError(
      EXIT_REFUSED,
      'invalid_input',
      'spool_record_limit_exceeded',
      ['spool'],
      `Partition exceeds maximum ${MAX_SPOOL_RECORDS} records.`,
    );
  }
  const sourceDir = join(spoolDir, source);
  mkdirSync(sourceDir, { recursive: true, mode: 0o700 });

  const safePart = sanitizePartitionName(partitionName);
  const finalPath = join(sourceDir, `${safePart}.jsonl`);
  const tmpPath = join(sourceDir, `.${safePart}.tmp.${process.pid}.${randomUUID()}`);

  const lines = records.map((rec) =>
    JSON.stringify({
      type: source,
      observed_at: observedAtIso,
      ...rec,
    }),
  );
  const payload = lines.length > 0 ? lines.join('\n') + '\n' : '';
  const bytes = Buffer.from(payload, 'utf8');
  if (bytes.byteLength > MAX_SPOOL_FILE_BYTES) {
    throw new EduOpsError(
      EXIT_REFUSED,
      'invalid_input',
      'spool_size_limit_exceeded',
      ['spool'],
      `Partition exceeds maximum ${MAX_SPOOL_FILE_BYTES} bytes.`,
    );
  }

  const sha256 = createHash('sha256').update(bytes).digest('hex');

  const fd = openSync(
    tmpPath,
    constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW,
    0o600,
  );
  try {
    const st = fstatSync(fd);
    if (!st.isFile() || st.nlink !== 1 || (st.mode & 0o777) !== 0o600) {
      throw Error('spool_temp_file_unqualified');
    }
    if (bytes.byteLength > 0) {
      writeSync(fd, bytes, 0, bytes.byteLength, 0);
    }
    fsyncSync(fd);
  } catch (err) {
    try {
      closeSync(fd);
    } catch {
      /* ignore */
    }
    try {
      unlinkSync(tmpPath);
    } catch {
      /* ignore */
    }
    throw err;
  }
  closeSync(fd);
  renameSync(tmpPath, finalPath);

  const dirFd = openSync(dirname(finalPath), constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    fsyncSync(dirFd);
  } finally {
    closeSync(dirFd);
  }

  return {
    path: finalPath,
    sha256,
    byteLength: bytes.byteLength,
    recordCount: records.length,
  };
}

/**
 * 3-Tier Palantir Ontology Incremental Cache (`academy_read` v3).
 *
 * - Tier 0 (`tier0_immutable`, 365d): `textbook_unit_catalog`, `item_bank_entry`
 * - Tier 1 (`tier1_watermark`, 30d): `registered_book`, `section_attempt`, past `lesson_record`,
 *   `lesson_day`, `assessment_result`, `alimtalk_dispatch`, `cism_weekly_record`
 * - Tier 2 (`tier2_live`, 10m TTL + `--fresh`): `prestudy_snapshot`, `attendance_snapshot`,
 *   today's `lesson_record`
 */
export class AcademyReadCache {
  readonly storeDir: string;
  readonly spoolDir: string;
  readonly sqlitePath: string;
  readonly tier2TtlMs: number;
  readonly #now: () => number;
  readonly #ontRunner: OntIndexRunner | null;
  readonly #db: Database;

  constructor(options: CacheStoreOptions) {
    this.storeDir = options.storeDir;
    this.spoolDir = options.spoolDir ?? join(options.storeDir, 'spool');
    this.sqlitePath = options.sqlitePath ?? join(options.storeDir, 'edu-ops-cache.sqlite');
    this.tier2TtlMs = options.tier2TtlMs ?? TIER2_FRESH_FOR_S * 1000;
    this.#now = options.now ?? Date.now;
    this.#ontRunner = options.ontRunner ?? null;

    mkdirSync(this.storeDir, { recursive: true, mode: 0o700 });
    mkdirSync(this.spoolDir, { recursive: true, mode: 0o700 });

    this.#db = new Database(this.sqlitePath, { create: true });
    try {
      chmodSync(this.sqlitePath, 0o600);
    } catch {
      // ignore if filesystem does not support chmod
    }
    this.#db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA busy_timeout = 5000;');
    this.#initSchema();
  }

  nowMs(): number {
    return this.#now();
  }

  close(): void {
    this.#db.close();
  }

  #initSchema(): void {
    this.#db.exec(`
      CREATE TABLE IF NOT EXISTS cache_meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS object_registered_book (
        pk TEXT PRIMARY KEY,
        student_id TEXT NOT NULL,
        book_no TEXT NOT NULL,
        book_label TEXT NOT NULL,
        course_key TEXT NOT NULL,
        binding_ordinal INTEGER NOT NULL,
        hint TEXT,
        observed_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_reg_book_student ON object_registered_book(student_id);

      CREATE TABLE IF NOT EXISTS object_section_attempt (
        pk TEXT PRIMARY KEY,
        student_id TEXT NOT NULL,
        book TEXT NOT NULL,
        book_no TEXT NOT NULL,
        book_book_label TEXT NOT NULL,
        index_ordinal INTEGER NOT NULL,
        source_title TEXT NOT NULL,
        source_date_literal TEXT,
        source_date_precision TEXT NOT NULL,
        correct_count INTEGER,
        item_count INTEGER,
        graded INTEGER NOT NULL,
        wrong_ordinals TEXT,
        observed_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_sec_attempt_student ON object_section_attempt(student_id);

      CREATE TABLE IF NOT EXISTS object_lesson_record (
        pk TEXT PRIMARY KEY,
        source_namespace TEXT NOT NULL,
        student_id TEXT NOT NULL,
        lesson_date TEXT NOT NULL,
        row_ordinal INTEGER NOT NULL,
        course_id TEXT NOT NULL,
        course_label TEXT NOT NULL,
        membership_key TEXT NOT NULL,
        record_key TEXT,
        attendance TEXT NOT NULL,
        attendance_label TEXT NOT NULL,
        progress TEXT NOT NULL,
        homework TEXT NOT NULL,
        lesson_memo TEXT NOT NULL,
        daily_test_assessment TEXT NOT NULL,
        previous_homework_assessment TEXT NOT NULL,
        cut_fields INTEGER NOT NULL,
        observed_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_lesson_rec_student_date ON object_lesson_record(student_id, lesson_date);

      CREATE TABLE IF NOT EXISTS object_lesson_day (
        lesson_date TEXT PRIMARY KEY,
        source_namespace TEXT NOT NULL,
        row_count INTEGER NOT NULL,
        stored_count INTEGER NOT NULL,
        outside_roster_count INTEGER NOT NULL,
        cut_fields INTEGER NOT NULL,
        observed_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS object_textbook_unit_catalog (
        pk TEXT PRIMARY KEY,
        book_no TEXT NOT NULL,
        book_label TEXT NOT NULL,
        school_level TEXT NOT NULL,
        unit_code TEXT NOT NULL,
        unit_title TEXT NOT NULL,
        section_ordinal INTEGER NOT NULL,
        section_kind TEXT,
        cl1 TEXT,
        cl2 TEXT,
        cl3 TEXT,
        cl4 TEXT,
        observed_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_tuc_book ON object_textbook_unit_catalog(book_no);

      CREATE TABLE IF NOT EXISTS object_item_bank_entry (
        exam_no TEXT PRIMARY KEY,
        cl1 TEXT NOT NULL,
        cl2 TEXT NOT NULL,
        cl3 TEXT,
        cl4 TEXT,
        type_code TEXT,
        type_name TEXT,
        difficulty TEXT,
        lecture_key TEXT,
        card_url TEXT,
        usage_count INTEGER,
        observed_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_item_bank_unit ON object_item_bank_entry(cl1, cl2, cl3);

      CREATE TABLE IF NOT EXISTS object_assessment_result (
        pk TEXT PRIMARY KEY,
        student_id TEXT NOT NULL,
        ass_no TEXT NOT NULL,
        test_gubun TEXT,
        testing_no TEXT NOT NULL,
        paper_no TEXT,
        paper_title TEXT NOT NULL,
        taken_date TEXT NOT NULL,
        score INTEGER,
        correct_count INTEGER,
        item_count INTEGER,
        wrong_ordinals TEXT,
        teacher_id TEXT,
        observed_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_assess_student_date ON object_assessment_result(student_id, taken_date);

      CREATE TABLE IF NOT EXISTS object_alimtalk_dispatch (
        alim_key TEXT PRIMARY KEY,
        student_id TEXT NOT NULL,
        report_seq TEXT,
        report_date TEXT NOT NULL,
        is_reserve INTEGER NOT NULL,
        sent_datetime TEXT,
        status TEXT NOT NULL,
        template_kind TEXT,
        teacher_id TEXT,
        observed_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_alimtalk_student_date ON object_alimtalk_dispatch(student_id, report_date);

      CREATE TABLE IF NOT EXISTS object_cism_weekly_record (
        pk TEXT PRIMARY KEY,
        teacher_id TEXT NOT NULL,
        month TEXT NOT NULL,
        week_index TEXT NOT NULL,
        lesson_date TEXT,
        entry_count INTEGER NOT NULL,
        summary_sha256 TEXT NOT NULL,
        observed_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS object_prestudy_snapshot (
        pk TEXT PRIMARY KEY,
        student_id TEXT NOT NULL,
        prestudy_key TEXT NOT NULL,
        analysis_key TEXT,
        status TEXT NOT NULL,
        video_expired INTEGER NOT NULL,
        has_ai_report INTEGER NOT NULL,
        score INTEGER,
        lesson_date TEXT,
        teacher_id TEXT,
        observed_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_prestudy_student ON object_prestudy_snapshot(student_id);

      CREATE TABLE IF NOT EXISTS object_attendance_snapshot (
        pk TEXT PRIMARY KEY,
        student_id TEXT NOT NULL,
        lesson_date TEXT NOT NULL,
        attendance_code TEXT NOT NULL,
        attendance_label TEXT NOT NULL,
        group_label TEXT,
        teacher_id TEXT,
        observed_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS object_cache_watermark (
        native_key TEXT PRIMARY KEY,
        tier TEXT NOT NULL,
        entity_kind TEXT NOT NULL,
        scope_key TEXT NOT NULL,
        watermark_value TEXT NOT NULL,
        last_synced_at TEXT NOT NULL,
        synced_at_ms INTEGER NOT NULL,
        record_count INTEGER NOT NULL,
        source_sha256 TEXT
      );

      CREATE TABLE IF NOT EXISTS cache_payload_envelope (
        cache_key TEXT PRIMARY KEY,
        tier TEXT NOT NULL,
        entity_kind TEXT NOT NULL,
        scope_key TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        synced_at_ms INTEGER NOT NULL,
        watermark_value TEXT
      );

      CREATE TABLE IF NOT EXISTS object_paper_item (
        pk TEXT PRIMARY KEY,
        paper_no TEXT NOT NULL,
        ordinal INTEGER NOT NULL,
        lecture_key TEXT,
        outer_lecture_key TEXT,
        pat_no TEXT,
        pat_name TEXT,
        item_type TEXT,
        difficulty INTEGER,
        unit_name TEXT,
        max_score REAL,
        observed_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_paper_item_paper ON object_paper_item(paper_no);
      CREATE INDEX IF NOT EXISTS idx_paper_item_lecture ON object_paper_item(lecture_key);

      CREATE TABLE IF NOT EXISTS object_attempt_item (
        pk TEXT PRIMARY KEY,
        student_id TEXT NOT NULL,
        testing_no TEXT NOT NULL,
        paper_no TEXT,
        ass_no TEXT,
        ordinal INTEGER NOT NULL,
        lecture_key TEXT,
        outer_lecture_key TEXT,
        pat_no TEXT,
        pat_name TEXT,
        item_type TEXT,
        difficulty INTEGER,
        max_score REAL,
        score REAL,
        result TEXT NOT NULL,
        source_call TEXT NOT NULL,
        observed_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_attempt_item_student_testing ON object_attempt_item(student_id, testing_no);
      CREATE INDEX IF NOT EXISTS idx_attempt_item_testing ON object_attempt_item(testing_no);
      CREATE INDEX IF NOT EXISTS idx_attempt_item_lecture ON object_attempt_item(lecture_key);
      CREATE INDEX IF NOT EXISTS idx_attempt_item_student_result ON object_attempt_item(student_id, result, lecture_key);
      CREATE INDEX IF NOT EXISTS idx_attempt_item_student_pat ON object_attempt_item(student_id, pat_no, result);

      CREATE TABLE IF NOT EXISTS item_card (
        lecture_key TEXT NOT NULL,
        variant TEXT NOT NULL,
        card_sha256 TEXT NOT NULL,
        bytes INTEGER NOT NULL,
        fetched_at TEXT NOT NULL,
        superseded_at TEXT,
        PRIMARY KEY (lecture_key, variant, card_sha256)
      );
      CREATE INDEX IF NOT EXISTS idx_item_card_active ON item_card(lecture_key, variant, superseded_at);

      CREATE TABLE IF NOT EXISTS item_tag (
        lecture_key TEXT NOT NULL,
        variant TEXT NOT NULL,
        card_sha256 TEXT NOT NULL,
        tag TEXT NOT NULL,
        value TEXT NOT NULL,
        status TEXT NOT NULL,
        method TEXT NOT NULL,
        method_version TEXT NOT NULL,
        evidence TEXT NOT NULL,
        verified_at TEXT NOT NULL,
        PRIMARY KEY (lecture_key, variant, card_sha256, tag, value)
      );
      CREATE INDEX IF NOT EXISTS idx_item_tag_lookup ON item_tag(lecture_key, variant, tag, value);
    `);

    this.#db
      .query('INSERT OR REPLACE INTO cache_meta (key, value) VALUES (?, ?)')
      .run('schema_version', String(ACADEMY_READ_SCHEMA_VERSION));
  }

  // ---- Native academy_read@3 SQL Functions (exact parity with ontology/academy-read.schema.json) ----

  /** `sql_student_cache_brief(student_id)` */
  sqlStudentCacheBrief(studentId: string): StudentCacheBrief {
    const row = this.#db
      .query(
        `SELECT ? AS student_id,
          (SELECT count(*) FROM object_registered_book WHERE student_id = ?) AS books_count,
          (SELECT count(*) FROM object_section_attempt WHERE student_id = ?) AS sections_count,
          (SELECT count(*) FROM object_lesson_record WHERE student_id = ?) AS lesson_records_count,
          coalesce((SELECT max(lesson_date) FROM object_lesson_record WHERE student_id = ?), '') AS latest_lesson_date,
          (SELECT count(*) FROM object_assessment_result WHERE student_id = ?) AS assessments_count,
          coalesce((SELECT CASE max(taken_date) WHEN '' THEN '${UNKNOWN_TAKEN_DATE}' ELSE max(taken_date) END FROM object_assessment_result WHERE student_id = ?), '') AS latest_assessment_date,
          (SELECT count(*) FROM object_alimtalk_dispatch WHERE student_id = ?) AS alimtalk_count,
          coalesce((SELECT max(report_date) FROM object_alimtalk_dispatch WHERE student_id = ?), '') AS latest_alimtalk_date,
          (SELECT count(*) FROM object_prestudy_snapshot WHERE student_id = ?) AS prestudy_count`,
      )
      .get(
        studentId,
        studentId,
        studentId,
        studentId,
        studentId,
        studentId,
        studentId,
        studentId,
        studentId,
        studentId,
      ) as StudentCacheBrief;
    return row;
  }

  /** When the oldest stored book and section row of a student was read (null: no row). */
  oldestBookRows(studentId: string): { books: number | null; sections: number | null } {
    const row = this.#db
      .query(
        `SELECT (SELECT min(observed_at) FROM object_registered_book WHERE student_id = ?) AS books,
                (SELECT min(observed_at) FROM object_section_attempt WHERE student_id = ?) AS sections`,
      )
      .get(studentId, studentId) as { books: string | null; sections: string | null };
    return {
      books: row.books === null ? null : Date.parse(row.books),
      sections: row.sections === null ? null : Date.parse(row.sections),
    };
  }

  /** `sql_student_wrong_bank(student_id, since?)` */
  sqlStudentWrongBank(studentId: string, since: string | null = null): StudentWrongBankRow[] {
    return this.#db
      .query(
        `WITH item_wrongs AS (
           SELECT student_id, testing_no,
                  group_concat(ordinal, ', ') AS wrong_ordinals
           FROM (
             SELECT student_id, testing_no, ordinal
             FROM object_attempt_item
             WHERE student_id = ? AND result = 'X'
             ORDER BY testing_no ASC, ordinal ASC
           )
           GROUP BY student_id, testing_no
         )
         SELECT coalesce(nullif(r.taken_date, ''), '${UNKNOWN_TAKEN_DATE}') AS taken_date,
                r.ass_no AS ass_no,
                r.testing_no AS testing_no,
                coalesce(r.paper_no, '') AS paper_no,
                r.paper_title AS paper_title,
                coalesce(iw.wrong_ordinals, r.wrong_ordinals, '') AS wrong_ordinals
         FROM object_assessment_result r
         LEFT JOIN item_wrongs iw
           ON iw.student_id = r.student_id AND iw.testing_no = r.testing_no
         WHERE r.student_id = ?
           AND coalesce(iw.wrong_ordinals, r.wrong_ordinals, '') != ''
           AND (? IS NULL OR r.taken_date >= ? OR r.taken_date = '')
         ORDER BY r.taken_date DESC, r.testing_no DESC
         LIMIT 100`,
      )
      .all(studentId, studentId, since, since) as StudentWrongBankRow[];
  }

  /** Item-level wrong history joined with assessment metadata, Tier 0 paper/item-bank labels, and Tier 0 item_bank_text presence. */
  sqlStudentWrongItems(studentId: string, since: string | null = null, limit = 200): StudentWrongItemRow[] {
    return this.queryStudentItemAudit({
      studentId,
      result: 'X',
      since,
      limit,
    });
  }

  /** Item-label audit query across all cached attempt × item rows for one student (with retroactive Tier 0 enrichment). */
  queryStudentItemAudit(filter: {
    studentId: string;
    lectureKey?: string | null;
    patNo?: string | null;
    result?: AttemptItemResult | null;
    since?: string | null;
    limit?: number;
  }): StudentWrongItemRow[] {
    const where: string[] = ['ai.student_id = ?'];
    const args: Array<string | number | null> = [filter.studentId];
    if (filter.result) {
      where.push('ai.result = ?');
      args.push(filter.result);
    }
    if (filter.lectureKey) {
      where.push('ai.lecture_key = ?');
      args.push(filter.lectureKey);
    }
    if (filter.patNo) {
      where.push('coalesce(ai.pat_no, pi.pat_no, ib.type_code) = ?');
      args.push(filter.patNo);
    }
    if (filter.since) {
      where.push("(ar.taken_date >= ? OR coalesce(ar.taken_date, '') = '')");
      args.push(filter.since);
    }
    const cap = Math.max(1, Math.min(500, filter.limit ?? 200));
    args.push(cap);

    const rows = this.#db
      .query(
        `WITH ar_one AS (
           SELECT student_id, testing_no,
                  max(taken_date) AS taken_date,
                  max(ass_no) AS ass_no,
                  max(paper_no) AS paper_no,
                  max(paper_title) AS paper_title
           FROM object_assessment_result
           WHERE student_id = ?
           GROUP BY student_id, testing_no
         ),
         ib_one AS (
           SELECT lecture_key,
                  min(nullif(type_code, '')) AS type_code,
                  min(nullif(type_name, '')) AS type_name
           FROM object_item_bank_entry
           WHERE lecture_key IS NOT NULL
           GROUP BY lecture_key
         )
         SELECT coalesce(nullif(ar.taken_date, ''), '${UNKNOWN_TAKEN_DATE}') AS taken_date,
                coalesce(ar.ass_no, ai.ass_no, '') AS ass_no,
                ai.testing_no AS testing_no,
                coalesce(ai.paper_no, ar.paper_no, '') AS paper_no,
                coalesce(ar.paper_title, '') AS paper_title,
                ai.ordinal AS ordinal,
                ai.lecture_key AS lecture_key,
                coalesce(ai.outer_lecture_key, pi.outer_lecture_key) AS outer_lecture_key,
                coalesce(ai.pat_no, pi.pat_no, ib.type_code) AS pat_no,
                coalesce(ai.pat_name, pi.pat_name, ib.type_name) AS pat_name,
                coalesce(ai.item_type, pi.item_type) AS item_type,
                coalesce(ai.difficulty, pi.difficulty) AS difficulty,
                coalesce(ai.max_score, pi.max_score) AS max_score,
                coalesce(
                  ai.score,
                  CASE
                    WHEN coalesce(ai.max_score, pi.max_score) IS NOT NULL AND ai.result = 'O' THEN coalesce(ai.max_score, pi.max_score)
                    WHEN coalesce(ai.max_score, pi.max_score) IS NOT NULL AND ai.result = 'X' THEN 0
                    ELSE NULL
                  END
                ) AS score,
                ai.result AS result,
                ai.source_call AS source_call,
                ai.observed_at AS observed_at,
                EXISTS (
                  SELECT 1 FROM cache_payload_envelope env
                  WHERE env.entity_kind = 'item_bank_text'
                    AND ai.lecture_key IS NOT NULL
                    AND env.cache_key = ('item_bank:text:v4:' || ai.lecture_key || ':' || coalesce(ai.item_type, pi.item_type, 'obj'))
                ) AS has_item_text
         FROM object_attempt_item ai
         LEFT JOIN ar_one ar
           ON ar.student_id = ai.student_id AND ar.testing_no = ai.testing_no
         LEFT JOIN object_paper_item pi
           ON pi.paper_no = coalesce(ai.paper_no, ar.paper_no) AND pi.ordinal = ai.ordinal
         LEFT JOIN ib_one ib
           ON ib.lecture_key = ai.lecture_key
         WHERE ${where.join(' AND ')}
         ORDER BY ar.taken_date DESC, ai.testing_no DESC, ai.ordinal ASC
         LIMIT ?`,
      )
      .all(filter.studentId, ...args) as Array<Omit<StudentWrongItemRow, 'has_item_text'> & { has_item_text: number }>;

    return rows.map((r) => ({ ...r, has_item_text: Boolean(r.has_item_text) }));
  }

  /** `sql_alimtalk_dedup_check(student_id, report_date, report_seq?)` */
  sqlAlimtalkDedupCheck(
    studentId: string,
    reportDate: string,
    reportSeq: string | null = null,
  ): AlimtalkDedupRow[] {
    const rows = this.#db
      .query(
        `SELECT alim_key AS alim_key, coalesce(report_seq, '') AS report_seq,
                is_reserve AS is_reserve, coalesce(sent_datetime, '') AS sent_datetime,
                status AS status
         FROM object_alimtalk_dispatch
         WHERE student_id = ? AND report_date = ?
           AND (? IS NULL OR report_seq = ?)
         ORDER BY alim_key DESC
         LIMIT 20`,
      )
      .all(studentId, reportDate, reportSeq, reportSeq) as Array<
      Omit<AlimtalkDedupRow, 'is_reserve'> & { is_reserve: number }
    >;
    return rows.map((r) => ({ ...r, is_reserve: Boolean(r.is_reserve) }));
  }

  /** `sql_cache_tier_health()` */
  sqlCacheTierHealth(): Omit<CacheWatermarkRow, 'native_key' | 'source_sha256'>[] {
    return this.#db
      .query(
        `SELECT tier AS tier, entity_kind AS entity_kind, scope_key AS scope_key,
                watermark_value AS watermark_value, last_synced_at AS last_synced_at,
                record_count AS record_count
         FROM object_cache_watermark
         ORDER BY tier ASC, entity_kind ASC, scope_key ASC
         LIMIT 200`,
      )
      .all() as Omit<CacheWatermarkRow, 'native_key' | 'source_sha256'>[];
  }

  // ---- Watermark & Envelope Helpers ----

  watermarkKey(tier: CacheTier, entityKind: string, scopeKey: string): string {
    return `${tier}|${entityKind}|${scopeKey}`;
  }

  getWatermark(tier: CacheTier, entityKind: string, scopeKey: string): (CacheWatermarkRow & { synced_at_ms: number }) | null {
    const key = this.watermarkKey(tier, entityKind, scopeKey);
    const row = this.#db
      .query(
        `SELECT native_key, tier, entity_kind, scope_key, watermark_value,
                last_synced_at, synced_at_ms, record_count, source_sha256
         FROM object_cache_watermark WHERE native_key = ?`,
      )
      .get(key) as (CacheWatermarkRow & { synced_at_ms: number }) | null;
    return row ?? null;
  }

  /**
   * Commits a spool partition + optional `ont index` + `record_cache_watermark`.
   * R9 invariant: if `ont index` exits non-zero, throws `index_failed` (exit 3)
   * and leaves the previous watermark UNCHANGED.
   */
  commitSpoolAndWatermark(params: {
    source: AcademyReadSource;
    tier?: CacheTier;
    scopeKey: string;
    partitionName: string;
    watermarkValue: string;
    records: readonly Record<string, unknown>[];
  }): { spoolPath: string; sha256: string; watermark: CacheWatermarkRow } {
    const tier = params.tier ?? SOURCE_TIER[params.source];
    const nowMs = this.#now();
    const observedAtIso = formatIsoTimestamp(nowMs);

    const spool = writeSpoolPartitionAtomic(
      this.spoolDir,
      params.source,
      params.partitionName,
      params.records,
      observedAtIso,
    );

    if (this.#ontRunner) {
      const idx = this.#ontRunner.indexSource(this.storeDir, params.source);
      if (idx.exitCode !== 0) {
        throw new EduOpsError(
          EXIT_UNAVAILABLE,
          'system_error',
          'index_failed',
          ['ont_index', params.source],
          'ont index exited non-zero; previous cache_watermark was preserved unchanged.',
        );
      }
    }

    const watermark: CacheWatermarkRow = {
      native_key: this.watermarkKey(tier, params.source, params.scopeKey),
      tier,
      entity_kind: params.source,
      scope_key: params.scopeKey,
      watermark_value: params.watermarkValue,
      last_synced_at: observedAtIso,
      record_count: params.records.length,
      source_sha256: spool.sha256,
    };

    if (this.#ontRunner?.recordWatermark) {
      const recRes = this.#ontRunner.recordWatermark(this.storeDir, watermark);
      if (recRes.exitCode !== 0) {
        throw new EduOpsError(
          EXIT_UNAVAILABLE,
          'system_error',
          'watermark_commit_failed',
          ['ont_action', 'record_cache_watermark'],
          'record_cache_watermark failed; inspect ont-sql store health.',
        );
      }
    }

    this.#db
      .query(
        `INSERT OR REPLACE INTO object_cache_watermark
         (native_key, tier, entity_kind, scope_key, watermark_value, last_synced_at, synced_at_ms, record_count, source_sha256)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        watermark.native_key,
        watermark.tier,
        watermark.entity_kind,
        watermark.scope_key,
        watermark.watermark_value,
        watermark.last_synced_at,
        nowMs,
        watermark.record_count,
        watermark.source_sha256,
      );

    return { spoolPath: spool.path, sha256: spool.sha256, watermark };
  }

  getEnvelope<T = Record<string, unknown>>(
    cacheKey: string,
  ): { payload: T; tier: CacheTier; syncedAtMs: number; watermarkValue: string | null } | null {
    const row = this.#db
      .query(
        `SELECT payload_json, tier, synced_at_ms, watermark_value
         FROM cache_payload_envelope WHERE cache_key = ?`,
      )
      .get(cacheKey) as {
      payload_json: string;
      tier: CacheTier;
      synced_at_ms: number;
      watermark_value: string | null;
    } | null;
    if (!row) return null;
    return {
      payload: JSON.parse(row.payload_json) as T,
      tier: row.tier,
      syncedAtMs: row.synced_at_ms,
      watermarkValue: row.watermark_value,
    };
  }

  listEnvelopesByPrefix<T = Record<string, unknown>>(
    prefix: string,
  ): Array<{ cacheKey: string; payload: T; tier: CacheTier; syncedAtMs: number }> {
    const rows = this.#db
      .query(
        `SELECT cache_key, payload_json, tier, synced_at_ms
         FROM cache_payload_envelope WHERE cache_key LIKE ?`,
      )
      .all(`${prefix}%`) as Array<{
      cache_key: string;
      payload_json: string;
      tier: CacheTier;
      synced_at_ms: number;
    }>;
    const out: Array<{ cacheKey: string; payload: T; tier: CacheTier; syncedAtMs: number }> = [];
    for (const row of rows) {
      try {
        out.push({
          cacheKey: row.cache_key,
          payload: JSON.parse(row.payload_json) as T,
          tier: row.tier,
          syncedAtMs: row.synced_at_ms,
        });
      } catch {
        // Ignore malformed envelope rows.
      }
    }
    return out;
  }

  /** The keys alone, for a caller that decides by them which payloads it reads. */
  listEnvelopeKeys(prefix: string): string[] {
    return (
      this.#db.query('SELECT cache_key FROM cache_payload_envelope WHERE cache_key >= ? AND cache_key < ?').all(prefix, `${prefix}\uffff`) as Array<{ cache_key: string }>
    ).map((r) => r.cache_key);
  }

  /** The payloads of many keys; a key that is not stored, or whose payload is malformed, is absent. */
  getEnvelopes(cacheKeys: readonly string[]): Map<string, unknown> {
    const out = new Map<string, unknown>();
    for (const r of this.#allIn<{ cache_key: string; payload_json: string }>(
      (marks) => `SELECT cache_key, payload_json FROM cache_payload_envelope WHERE cache_key IN (${marks})`,
      cacheKeys,
    )) {
      try { out.set(r.cache_key, JSON.parse(r.payload_json)); } catch { /* as listEnvelopesByPrefix: a malformed row is no row */ }
    }
    return out;
  }

  #allIn<T>(sql: (marks: string) => string, values: readonly string[]): T[] {
    const rows: T[] = [];
    for (let i = 0; i < values.length; i += 500) {
      const part = values.slice(i, i + 500);
      rows.push(...(this.#db.query(sql(part.map(() => '?').join(', '))).all(...part) as T[]));
    }
    return rows;
  }

  putEnvelope(params: {
    cacheKey: string;
    tier: CacheTier;
    entityKind: string;
    scopeKey: string;
    payload: unknown;
    watermarkValue?: string | null;
  }): void {
    this.#db
      .query(
        `INSERT OR REPLACE INTO cache_payload_envelope
         (cache_key, tier, entity_kind, scope_key, payload_json, synced_at_ms, watermark_value)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        params.cacheKey,
        params.tier,
        params.entityKind,
        params.scopeKey,
        JSON.stringify(params.payload),
        this.#now(),
        params.watermarkValue ?? null,
      );
  }

  isTier2Fresh(syncedAtMs: number): boolean {
    const ageMs = this.#now() - syncedAtMs;
    return ageMs >= 0 && ageMs < this.tier2TtlMs;
  }

  // ---- Structured Object Upserts & Reads ----

  upsertItemBankEntries(entries: readonly ItemBankEntryRow[]): void {
    const observedAt = formatIsoTimestamp(this.#now());
    const stmt = this.#db.query(
      `INSERT OR REPLACE INTO object_item_bank_entry
       (exam_no, cl1, cl2, cl3, cl4, type_code, type_name, difficulty, lecture_key, card_url, usage_count, observed_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    const tx = this.#db.transaction((rows: readonly ItemBankEntryRow[]) => {
      for (const r of rows) {
        stmt.run(
          r.exam_no,
          r.cl1,
          r.cl2,
          r.cl3,
          r.cl4,
          r.type_code,
          r.type_name,
          r.difficulty,
          r.lecture_key,
          r.card_url,
          r.usage_count,
          observedAt,
        );
      }
    });
    tx(entries);
  }

  queryItemBankEntries(filter: {
    cl1?: string;
    cl2?: string;
    cl3?: string;
    cl4?: string;
    typeCode?: string;
    difficulty?: string;
  }): ItemBankEntryRow[] {
    const where: string[] = [];
    const args: (string | number)[] = [];
    if (filter.cl1) {
      where.push('cl1 = ?');
      args.push(filter.cl1);
    }
    if (filter.cl2) {
      where.push('cl2 = ?');
      args.push(filter.cl2);
    }
    if (filter.cl3) {
      where.push('cl3 = ?');
      args.push(filter.cl3);
    }
    if (filter.cl4) {
      where.push('cl4 = ?');
      args.push(filter.cl4);
    }
    if (filter.typeCode) {
      where.push('type_code = ?');
      args.push(filter.typeCode);
    }
    if (filter.difficulty) {
      where.push('difficulty = ?');
      args.push(filter.difficulty);
    }
    const clause = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
    return this.#db
      .query(
        `SELECT exam_no, cl1, cl2, cl3, cl4, type_code, type_name, difficulty, lecture_key, card_url, usage_count
         FROM object_item_bank_entry ${clause} ORDER BY exam_no ASC LIMIT 500`,
      )
      .all(...args) as ItemBankEntryRow[];
  }

  upsertTextbookCatalog(entries: readonly TextbookUnitCatalogRow[]): void {
    const observedAt = formatIsoTimestamp(this.#now());
    const stmt = this.#db.query(
      `INSERT OR REPLACE INTO object_textbook_unit_catalog
       (pk, book_no, book_label, school_level, unit_code, unit_title, section_ordinal, section_kind, cl1, cl2, cl3, cl4, observed_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    const tx = this.#db.transaction((rows: readonly TextbookUnitCatalogRow[]) => {
      for (const r of rows) {
        stmt.run(
          `${r.book_no}|${r.unit_code}`,
          r.book_no,
          r.book_label,
          r.school_level,
          r.unit_code,
          r.unit_title,
          r.section_ordinal,
          r.section_kind,
          r.cl1,
          r.cl2,
          r.cl3,
          r.cl4,
          observedAt,
        );
      }
    });
    tx(entries);
  }

  upsertAssessmentResults(rows: readonly AssessmentResultRow[]): AssessmentResultRow[] {
    const observedAt = formatIsoTimestamp(this.#now());
    const selectExisting = this.#db.query(
      `SELECT taken_date, paper_no, test_gubun, item_count, score, correct_count, wrong_ordinals
       FROM object_assessment_result
       WHERE pk = ?`,
    );
    const stmt = this.#db.query(
      `INSERT OR REPLACE INTO object_assessment_result
       (pk, student_id, ass_no, test_gubun, testing_no, paper_no, paper_title, taken_date, score, correct_count, item_count, wrong_ordinals, teacher_id, observed_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    const tx = this.#db.transaction((list: readonly AssessmentResultRow[]): AssessmentResultRow[] => {
      const kept: AssessmentResultRow[] = [];
      for (const r of list) {
        const pk = `${r.student_id}|${r.ass_no}|${r.testing_no}`;
        const prev = selectExisting.get(pk) as {
          taken_date: string;
          paper_no: string | null;
          test_gubun: string | null;
          item_count: number | null;
          score: number | null;
          correct_count: number | null;
          wrong_ordinals: string | null;
        } | null;
        const takenDate = isKnownTakenDate(r.taken_date)
          ? r.taken_date
          : prev && isKnownTakenDate(prev.taken_date)
            ? prev.taken_date
            : null;
        const paperNo = r.paper_no !== null ? r.paper_no : (prev?.paper_no ?? null);
        const testGubun = r.test_gubun !== null ? r.test_gubun : (prev?.test_gubun ?? null);
        const itemCount = r.item_count !== null ? r.item_count : (prev?.item_count ?? null);
        // A list carries neither count: what the items said stays while the score is the same. Under another score it would be old.
        const counted = r.correct_count === null && r.wrong_ordinals === null && prev !== null && prev.score === r.score ? prev : r;
        stmt.run(
          pk,
          r.student_id,
          r.ass_no,
          testGubun,
          r.testing_no,
          paperNo,
          r.paper_title,
          takenDate ?? '',
          r.score,
          counted.correct_count,
          itemCount,
          counted.wrong_ordinals,
          r.teacher_id,
          observedAt,
        );
        kept.push({
          ...r,
          taken_date: takenDate,
          paper_no: paperNo,
          test_gubun: testGubun,
          item_count: itemCount,
        });
      }
      return kept;
    });
    return tx(rows);
  }

  queryAssessmentResults(studentId: string, startDate: string, endDate: string): AssessmentResultRow[] {
    // Only report correct_count when backed by verified object_attempt_item rows; legacy unverified
    // object_assessment_result.correct_count values (e.g. pre-fix o_questions) stay NULL.
    return this.#db
      .query(
        `WITH item_agg AS (
           SELECT student_id,
                  testing_no,
                  count(*) AS item_count,
                  sum(CASE WHEN result = 'O' THEN 1 ELSE 0 END) AS correct_count
           FROM object_attempt_item
           WHERE student_id = ?
           GROUP BY student_id, testing_no
         ),
         item_wrongs AS (
           SELECT student_id,
                  testing_no,
                  group_concat(ordinal, ', ') AS wrong_ordinals
           FROM (
             SELECT student_id, testing_no, ordinal
             FROM object_attempt_item
             WHERE student_id = ? AND result = 'X'
             ORDER BY testing_no ASC, ordinal ASC
           )
           GROUP BY student_id, testing_no
         )
         SELECT r.student_id,
                r.ass_no,
                r.test_gubun,
                r.testing_no,
                r.paper_no,
                r.paper_title,
                nullif(r.taken_date, '') AS taken_date,
                r.score,
                CASE WHEN ia.item_count IS NOT NULL THEN ia.correct_count ELSE NULL END AS correct_count,
                coalesce(ia.item_count, r.item_count) AS item_count,
                CASE
                  WHEN ia.item_count IS NOT NULL THEN coalesce(iw.wrong_ordinals, '')
                  ELSE r.wrong_ordinals
                END AS wrong_ordinals,
                r.teacher_id
         FROM object_assessment_result r
         LEFT JOIN item_agg ia
           ON ia.student_id = r.student_id AND ia.testing_no = r.testing_no
         LEFT JOIN item_wrongs iw
           ON iw.student_id = r.student_id AND iw.testing_no = r.testing_no
         WHERE r.student_id = ? AND ((r.taken_date >= ? AND r.taken_date <= ?) OR r.taken_date = '')
         ORDER BY r.taken_date DESC, r.testing_no DESC`,
      )
      .all(studentId, studentId, studentId, startDate, endDate) as AssessmentResultRow[];
  }

  // ---- Tier 0 Paper Items & Tier 1 Attempt Items (item-label audit) ----

  upsertPaperItems(rows: readonly PaperItemRow[]): void {
    if (rows.length === 0) return;
    const stmt = this.#db.query(
      `INSERT OR REPLACE INTO object_paper_item
       (pk, paper_no, ordinal, lecture_key, outer_lecture_key, pat_no, pat_name, item_type, difficulty, unit_name, max_score, observed_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    const tx = this.#db.transaction((list: readonly PaperItemRow[]) => {
      for (const r of list) {
        stmt.run(
          `${r.paper_no}|${r.ordinal}`,
          r.paper_no,
          r.ordinal,
          r.lecture_key,
          r.outer_lecture_key,
          r.pat_no,
          r.pat_name,
          r.item_type,
          r.difficulty,
          r.unit_name,
          r.max_score,
          r.observed_at,
        );
      }
    });
    tx(rows);
  }

  /**
   * Reads Tier 0 paper item metadata (`patNo`, `maxScore`, `lectureKey`, `type`).
   * Falls back to existing Tier 0 `paper:<paperNo>:*` envelopes and lazily backfills `object_paper_item`.
   */
  queryPaperItems(paperNo: string): PaperItemMeta[] {
    const rows = this.#db
      .query(
        `SELECT paper_no, ordinal, lecture_key, outer_lecture_key, pat_no, pat_name, item_type, difficulty, unit_name, max_score
         FROM object_paper_item
         WHERE paper_no = ?
         ORDER BY ordinal ASC`,
      )
      .all(paperNo) as Array<{
      paper_no: string;
      ordinal: number;
      lecture_key: string | null;
      outer_lecture_key: string | null;
      pat_no: string | null;
      pat_name: string | null;
      item_type: AttemptItemType | null;
      difficulty: number | null;
      unit_name: string | null;
      max_score: number | null;
    }>;
    if (rows.length > 0) {
      return rows.map((r) => ({
        paperNo: r.paper_no,
        ordinal: r.ordinal,
        lectureKey: r.lecture_key,
        outerLectureKey: r.outer_lecture_key,
        patNo: r.pat_no,
        patName: r.pat_name,
        type: r.item_type,
        difficulty: r.difficulty,
        unitName: r.unit_name,
        maxScore: r.max_score,
      }));
    }

    // Fallback to previously cached Tier 0 paper envelopes (any optionType) and backfill.
    const envRow = this.#db
      .query(
        `SELECT payload_json, synced_at_ms
         FROM cache_payload_envelope
         WHERE entity_kind = 'item_bank_entry' AND cache_key LIKE ?
         ORDER BY synced_at_ms DESC
         LIMIT 1`,
      )
      .get(`paper:${paperNo}:%`) as { payload_json: string; synced_at_ms: number } | null;
    if (!envRow) return [];
    try {
      const payload = JSON.parse(envRow.payload_json) as {
        examList?: Record<string, unknown>[];
        scoreList?: Record<string, unknown>[];
        observedAt?: string;
      };
      if (!Array.isArray(payload.examList) || payload.examList.length === 0) return [];
      const parsed = parsePaperItems(paperNo, payload.examList, Array.isArray(payload.scoreList) ? payload.scoreList : []);
      if (parsed.length > 0) {
        this.upsertPaperItems(toPaperItemRows(parsed, payload.observedAt ?? formatIsoTimestamp(envRow.synced_at_ms)));
      }
      return parsed;
    } catch {
      return [];
    }
  }

  /** Looks up known Tier 0 `pat_no` values by `lecture_key` from `object_paper_item` and `object_item_bank_entry`. */
  lookupItemBankPatNos(lectureKeys: readonly string[]): Map<string, string> {
    const out = new Map<string, string>();
    const unique = [...new Set(lectureKeys.filter(Boolean))];
    if (unique.length === 0) return out;
    const placeholders = unique.map(() => '?').join(', ');
    const paperRows = this.#db
      .query(
        `SELECT lecture_key, pat_no FROM object_paper_item
         WHERE lecture_key IN (${placeholders}) AND pat_no IS NOT NULL AND pat_no != ''`,
      )
      .all(...unique) as Array<{ lecture_key: string; pat_no: string }>;
    for (const r of paperRows) {
      if (!out.has(r.lecture_key)) out.set(r.lecture_key, r.pat_no);
    }
    const ibRows = this.#db
      .query(
        `SELECT lecture_key, type_code FROM object_item_bank_entry
         WHERE lecture_key IN (${placeholders}) AND type_code IS NOT NULL AND type_code != ''`,
      )
      .all(...unique) as Array<{ lecture_key: string; type_code: string }>;
    for (const r of ibRows) {
      if (!out.has(r.lecture_key)) out.set(r.lecture_key, r.type_code);
    }
    return out;
  }

  /** The type of each item, from a paper, the bank, an attempt or a stored `item-bank lectures` answer. */
  typesOfItems(lectureKeys: readonly string[]): Map<string, string> {
    const out = this.lookupItemBankPatNos(lectureKeys);
    for (const key of lectureKeys) {
      if (out.has(key)) continue;
      const seen = this.#db
        .query("SELECT pat_no FROM object_attempt_item WHERE lecture_key = ? AND coalesce(pat_no, '') != '' LIMIT 1")
        .get(key) as { pat_no: string } | null;
      if (seen) { out.set(key, seen.pat_no); continue; }
      for (const cacheKey of this.listEnvelopeKeys('item_bank:lectures:')) {
        if (!cacheKey.slice('item_bank:lectures:'.length).split(',').includes(key)) continue;
        const items = this.getEnvelope<{ items?: Record<string, unknown>[] }>(cacheKey)?.payload.items ?? [];
        const type = String(items.find((i) => String(i.lectureKey) === key)?.pat_no ?? '');
        if (type) { out.set(key, type); break; }
      }
    }
    return out;
  }

  /** The items of these types that stand on papers of the cache, one row an item. */
  paperItemsOfTypes(patNos: readonly string[]): Array<{
    lecture_key: string; pat_no: string; pat_name: string | null; item_type: AttemptItemType | null; difficulty: number | null; unit_name: string | null;
  }> {
    return this.#allIn(
      (marks) => `SELECT lecture_key, min(pat_no) AS pat_no, min(pat_name) AS pat_name, min(item_type) AS item_type,
                         min(difficulty) AS difficulty, min(unit_name) AS unit_name
                  FROM object_paper_item
                  WHERE pat_no IN (${marks}) AND coalesce(lecture_key, '') != ''
                  GROUP BY lecture_key ORDER BY CAST(lecture_key AS INTEGER)`,
      patNos,
    );
  }

  /**
   * Every item a pupil has met in any sitting, newest first, and the listed sittings whose items the cache does not know.
   * The items of a stored paper always count as met, also those that the results do not name. A sitting is known when every
   * item of its stored paper has a key, or every item of its stored results while no stored paper of it has more items:
   * fewer results than the paper has items are a part of an answer.
   */
  pupilItemState(studentId: string): {
    attempts: PupilItemAttempt[]; sittings: number; withoutItems: { testing_no: string; taken_date: string | null }[]; last_read: string | null;
  } {
    // The papers of each sitting, by the list of sittings or by the results: a sitting read alone is in no list.
    const papers = `papers AS (
      SELECT student_id, testing_no, paper_no FROM object_assessment_result WHERE student_id = ?1 AND coalesce(paper_no, '') != ''
      UNION SELECT student_id, testing_no, paper_no FROM object_attempt_item WHERE student_id = ?1 AND coalesce(paper_no, '') != '')`;
    const results = 'FROM object_attempt_item a WHERE a.student_id = r.student_id AND a.testing_no = r.testing_no';
    const byResults = `(EXISTS (SELECT 1 ${results}) AND NOT EXISTS (SELECT 1 ${results} AND coalesce(a.lecture_key, '') = '')
      AND NOT EXISTS (SELECT 1 FROM papers s WHERE s.testing_no = r.testing_no
        AND (SELECT count(*) FROM object_paper_item p WHERE p.paper_no = s.paper_no) > (SELECT count(*) ${results})))`;
    const byPaper = `(EXISTS (SELECT 1 FROM object_paper_item p WHERE p.paper_no = r.paper_no)
      AND NOT EXISTS (SELECT 1 FROM object_paper_item p WHERE p.paper_no = r.paper_no AND coalesce(p.lecture_key, '') = ''))`;
    const attempts = this.#db
      .query(
        `WITH ${papers}
         SELECT lecture_key, result, taken_date FROM (
           SELECT ai.lecture_key AS lecture_key, ai.result AS result, nullif(max(coalesce(ar.taken_date, '')), '') AS taken_date, ai.testing_no AS testing_no
           FROM object_attempt_item ai
           LEFT JOIN object_assessment_result ar ON ar.student_id = ai.student_id AND ar.testing_no = ai.testing_no
           WHERE ai.student_id = ?1 AND coalesce(ai.lecture_key, '') != ''
           GROUP BY ai.pk
           UNION ALL
           SELECT p.lecture_key, '${RESULT_NOT_READ}', (SELECT nullif(max(ar.taken_date), '') FROM object_assessment_result ar
             WHERE ar.student_id = r.student_id AND ar.testing_no = r.testing_no), r.testing_no
           FROM papers r JOIN object_paper_item p ON p.paper_no = r.paper_no
           WHERE coalesce(p.lecture_key, '') != '' AND NOT EXISTS (SELECT 1 ${results} AND a.lecture_key = p.lecture_key)
         ) ORDER BY taken_date DESC, testing_no DESC`,
      )
      .all(studentId) as PupilItemAttempt[];
    const withoutItems = this.#db
      .query(
        `WITH ${papers}
         SELECT testing_no, nullif(max(taken_date), '') AS taken_date FROM object_assessment_result r
         WHERE student_id = ?1 AND NOT ${byResults} AND NOT ${byPaper}
         GROUP BY testing_no ORDER BY taken_date DESC, testing_no DESC`,
      )
      .all(studentId) as { testing_no: string; taken_date: string | null }[];
    const sums = this.#db
      .query(
        `SELECT (SELECT count(DISTINCT testing_no) FROM object_attempt_item WHERE student_id = ?1) AS sittings,
                (SELECT max(observed_at) FROM object_attempt_item WHERE student_id = ?1) AS last_read`,
      )
      .get(studentId) as { sittings: number; last_read: string | null };
    return { attempts, withoutItems, ...sums };
  }

  /**
   * The day from which a pupil can have a sitting: that of the first course registration in any stored `student show`,
   * or of an older stored sitting (a test before the first course). null: no `student show` with a course is stored, or
   * one of its courses has no readable date.
   */
  firstClassDay(studentId: string): string | null {
    const days = this.listEnvelopesByPrefix<{ mode?: string; student?: { studentKey?: unknown }; courses?: { regist_datetime?: unknown }[] }>('student:')
      .filter((e) => e.payload.mode === 'show' && String(e.payload.student?.studentKey ?? '') === studentId)
      .flatMap((e) => (e.payload.courses ?? []).map((c) => String(c.regist_datetime ?? '').slice(0, 10)));
    // A course whose date cannot be read may be the first one.
    const registered = days.every(isKnownTakenDate) ? days.sort()[0] : undefined;
    if (!registered) return null;
    const { day } = this.#db
      .query("SELECT min(nullif(taken_date, '')) AS day FROM object_assessment_result WHERE student_id = ?")
      .get(studentId) as { day: string | null };
    return day !== null && day < registered ? day : registered;
  }

  upsertAttemptItems(rows: readonly AttemptItemRow[]): void {
    if (rows.length === 0) return;
    const stmt = this.#db.query(
      `INSERT OR REPLACE INTO object_attempt_item
       (pk, student_id, testing_no, paper_no, ass_no, ordinal, lecture_key, outer_lecture_key,
        pat_no, pat_name, item_type, difficulty, max_score, score, result, source_call, observed_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    const tx = this.#db.transaction((list: readonly AttemptItemRow[]) => {
      for (const r of list) {
        const sid = r.student_id || '';
        stmt.run(
          `${sid || 'single'}|${r.testing_no}|${r.ordinal}`,
          sid,
          r.testing_no,
          r.paper_no,
          r.ass_no,
          r.ordinal,
          r.lecture_key,
          r.outer_lecture_key,
          r.pat_no,
          r.pat_name,
          r.item_type,
          r.difficulty,
          r.max_score,
          r.score,
          r.result,
          r.source_call,
          r.observed_at,
        );
      }
    });
    tx(rows);
  }

  /** Queries cached attempt items for one `(studentId, testingNo)` with retroactive Tier 0 `pat_no` and `max_score` joins. */
  queryAttemptItems(params: { studentId?: string | null; testingNo: string }): AttemptItemRow[] {
    const sid = params.studentId ?? '';
    return this.#db
      .query(
        `WITH ib_one AS (
           SELECT lecture_key,
                  min(nullif(type_code, '')) AS type_code,
                  min(nullif(type_name, '')) AS type_name
           FROM object_item_bank_entry
           WHERE lecture_key IS NOT NULL
           GROUP BY lecture_key
         )
         SELECT ai.student_id,
                ai.testing_no,
                ai.paper_no,
                ai.ass_no,
                ai.ordinal,
                ai.lecture_key,
                coalesce(ai.outer_lecture_key, pi.outer_lecture_key) AS outer_lecture_key,
                coalesce(ai.pat_no, pi.pat_no, ib.type_code) AS pat_no,
                coalesce(ai.pat_name, pi.pat_name, ib.type_name) AS pat_name,
                coalesce(ai.item_type, pi.item_type) AS item_type,
                coalesce(ai.difficulty, pi.difficulty) AS difficulty,
                coalesce(ai.max_score, pi.max_score) AS max_score,
                coalesce(
                  ai.score,
                  CASE
                    WHEN coalesce(ai.max_score, pi.max_score) IS NOT NULL AND ai.result = 'O' THEN coalesce(ai.max_score, pi.max_score)
                    WHEN coalesce(ai.max_score, pi.max_score) IS NOT NULL AND ai.result = 'X' THEN 0
                    ELSE NULL
                  END
                ) AS score,
                ai.result,
                ai.source_call,
                ai.observed_at
         FROM object_attempt_item ai
         LEFT JOIN object_paper_item pi
           ON pi.paper_no = ai.paper_no AND pi.ordinal = ai.ordinal
         LEFT JOIN ib_one ib
           ON ib.lecture_key = ai.lecture_key
         WHERE ai.student_id = ? AND ai.testing_no = ?
         ORDER BY ai.ordinal ASC`,
      )
      .all(sid, params.testingNo) as AttemptItemRow[];
  }

  /** Batch-queries cached attempt items for one student across many `testing_no`s in a single SQL statement. */
  queryAttemptItemsBatch(studentId: string, testingNos: readonly string[]): Map<string, AttemptItemRow[]> {
    const out = new Map<string, AttemptItemRow[]>();
    const unique = [...new Set(testingNos.filter(Boolean))];
    if (unique.length === 0) return out;
    const placeholders = unique.map(() => '?').join(', ');
    const rows = this.#db
      .query(
        `WITH ib_one AS (
           SELECT lecture_key,
                  min(nullif(type_code, '')) AS type_code,
                  min(nullif(type_name, '')) AS type_name
           FROM object_item_bank_entry
           WHERE lecture_key IS NOT NULL
           GROUP BY lecture_key
         )
         SELECT ai.student_id,
                ai.testing_no,
                ai.paper_no,
                ai.ass_no,
                ai.ordinal,
                ai.lecture_key,
                coalesce(ai.outer_lecture_key, pi.outer_lecture_key) AS outer_lecture_key,
                coalesce(ai.pat_no, pi.pat_no, ib.type_code) AS pat_no,
                coalesce(ai.pat_name, pi.pat_name, ib.type_name) AS pat_name,
                coalesce(ai.item_type, pi.item_type) AS item_type,
                coalesce(ai.difficulty, pi.difficulty) AS difficulty,
                coalesce(ai.max_score, pi.max_score) AS max_score,
                coalesce(
                  ai.score,
                  CASE
                    WHEN coalesce(ai.max_score, pi.max_score) IS NOT NULL AND ai.result = 'O' THEN coalesce(ai.max_score, pi.max_score)
                    WHEN coalesce(ai.max_score, pi.max_score) IS NOT NULL AND ai.result = 'X' THEN 0
                    ELSE NULL
                  END
                ) AS score,
                ai.result,
                ai.source_call,
                ai.observed_at
         FROM object_attempt_item ai
         LEFT JOIN object_paper_item pi
           ON pi.paper_no = ai.paper_no AND pi.ordinal = ai.ordinal
         LEFT JOIN ib_one ib
           ON ib.lecture_key = ai.lecture_key
         WHERE ai.student_id = ? AND ai.testing_no IN (${placeholders})
         ORDER BY ai.testing_no ASC, ai.ordinal ASC`,
      )
      .all(studentId, ...unique) as AttemptItemRow[];
    for (const r of rows) {
      const bucket = out.get(r.testing_no);
      if (bucket) bucket.push(r);
      else out.set(r.testing_no, [r]);
    }
    return out;
  }

  /** Updates cached `object_assessment_result` summary columns from verified item-level observations. */
  updateAssessmentItemSummary(
    studentId: string,
    testingNo: string,
    summary: { correctCount: number; itemCount: number; wrongOrdinals: string },
  ): void {
    this.#db
      .query(
        `UPDATE object_assessment_result
         SET correct_count = ?, item_count = ?, wrong_ordinals = ?
         WHERE student_id = ? AND testing_no = ?`,
      )
      .run(summary.correctCount, summary.itemCount, summary.wrongOrdinals, studentId, testingNo);
  }

  upsertAlimtalkDispatches(rows: readonly AlimtalkDispatchRow[]): void {
    const observedAt = formatIsoTimestamp(this.#now());
    const stmt = this.#db.query(
      `INSERT OR REPLACE INTO object_alimtalk_dispatch
       (alim_key, student_id, report_seq, report_date, is_reserve, sent_datetime, status, template_kind, teacher_id, observed_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    const tx = this.#db.transaction((list: readonly AlimtalkDispatchRow[]) => {
      for (const r of list) {
        stmt.run(
          r.alim_key,
          r.student_id,
          r.report_seq,
          r.report_date,
          r.is_reserve ? 1 : 0,
          r.sent_datetime,
          r.status,
          r.template_kind,
          r.teacher_id,
          observedAt,
        );
      }
    });
    tx(rows);
  }

  /** Replaces the stored rows of the Alimtalk list page by those of one read of the whole page. A row without
   * a key of its own gets one from its place on the page, which names another row after each new dispatch,
   * so rows of two reads never stand side by side. The rows of our own send (they carry a `report_seq`)
   * stay, with their student and report; the page brings only their state up to date. */
  replaceAlimtalkPage(rows: readonly AlimtalkDispatchRow[], readAtMs: number): void {
    const observedAt = formatIsoTimestamp(readAtMs);
    const stmt = this.#db.query(
      `INSERT INTO object_alimtalk_dispatch
       (alim_key, student_id, report_seq, report_date, is_reserve, sent_datetime, status, template_kind, teacher_id, observed_at)
       VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(alim_key) DO UPDATE SET
         student_id = CASE WHEN report_seq IS NULL THEN excluded.student_id ELSE student_id END,
         report_date = excluded.report_date, is_reserve = excluded.is_reserve, sent_datetime = excluded.sent_datetime,
         status = excluded.status, template_kind = excluded.template_kind, observed_at = excluded.observed_at`,
    );
    this.#db.transaction(() => {
      this.#db.query('DELETE FROM object_alimtalk_dispatch WHERE report_seq IS NULL').run();
      for (const r of rows) {
        stmt.run(
          r.alim_key,
          r.student_id,
          r.report_date,
          r.is_reserve ? 1 : 0,
          r.sent_datetime,
          r.status,
          r.template_kind,
          r.teacher_id,
          observedAt,
        );
      }
    })();
  }

  /** Takes the student from every list-page row that the read at `readAtMs` (null: no such read) did not
   * store: earlier versions put the asked student on every row of the page. */
  dropUnvouchedAlimtalkLabels(readAtMs: number | null): void {
    this.#db
      .query(
        `UPDATE object_alimtalk_dispatch SET student_id = '0'
         WHERE report_seq IS NULL AND student_id <> '0' AND observed_at <> ?`,
      )
      .run(readAtMs === null ? '' : formatIsoTimestamp(readAtMs));
  }

  queryAlimtalkDispatches(filter: {
    studentId?: string;
    startDate?: string;
    endDate?: string;
  }): AlimtalkDispatchRow[] {
    const where: string[] = [];
    const args: string[] = [];
    if (filter.studentId) {
      where.push('student_id = ?');
      args.push(filter.studentId);
    }
    if (filter.startDate) {
      where.push('report_date >= ?');
      args.push(filter.startDate);
    }
    if (filter.endDate) {
      where.push('report_date <= ?');
      args.push(filter.endDate);
    }
    const clause = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
    const rows = this.#db
      .query(
        `SELECT alim_key, student_id, report_seq, report_date, is_reserve, sent_datetime, status, template_kind, teacher_id
         FROM object_alimtalk_dispatch ${clause}
         ORDER BY report_date DESC, alim_key DESC`,
      )
      .all(...args) as Array<Omit<AlimtalkDispatchRow, 'is_reserve'> & { is_reserve: number }>;
    return rows.map((r) => ({ ...r, is_reserve: Boolean(r.is_reserve) }));
  }

  upsertLessonRecords(rows: readonly LessonRecordRow[]): void {
    const observedAt = formatIsoTimestamp(this.#now());
    const stmt = this.#db.query(
      `INSERT OR REPLACE INTO object_lesson_record
       (pk, source_namespace, student_id, lesson_date, row_ordinal, course_id, course_label, membership_key, record_key,
        attendance, attendance_label, progress, homework, lesson_memo, daily_test_assessment, previous_homework_assessment, cut_fields, observed_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    const tx = this.#db.transaction((list: readonly LessonRecordRow[]) => {
      for (const r of list) {
        stmt.run(
          `${r.student_id}|${r.membership_key}|${r.lesson_date}`,
          r.source_namespace,
          r.student_id,
          r.lesson_date,
          r.row_ordinal,
          r.course_id,
          r.course_label,
          r.membership_key,
          r.record_key,
          r.attendance,
          r.attendance_label,
          r.progress,
          r.homework,
          r.lesson_memo,
          r.daily_test_assessment,
          r.previous_homework_assessment,
          r.cut_fields,
          observedAt,
        );
      }
    });
    tx(rows);
  }

  /** Lesson rows of one student before a date, newest first (Tier 1 rows written by `dailyrecord get`). */
  queryLessonRecordsBefore(studentId: string, beforeDate: string, limit = 20): Array<LessonRecordRow & { observed_at: string }> {
    return this.#db
      .query(
        `SELECT source_namespace, student_id, lesson_date, row_ordinal, course_id, course_label, membership_key, record_key,
                attendance, attendance_label, progress, homework, lesson_memo, daily_test_assessment, previous_homework_assessment, cut_fields, observed_at
         FROM object_lesson_record WHERE student_id = ? AND lesson_date < ? ORDER BY lesson_date DESC, row_ordinal ASC LIMIT ?`,
      )
      .all(studentId, beforeDate, limit) as Array<LessonRecordRow & { observed_at: string }>;
  }

  upsertCismWeeklyRecords(rows: readonly CismWeeklyRecordRow[]): void {
    const observedAt = formatIsoTimestamp(this.#now());
    const stmt = this.#db.query(
      `INSERT OR REPLACE INTO object_cism_weekly_record
       (pk, teacher_id, month, week_index, lesson_date, entry_count, summary_sha256, observed_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    const tx = this.#db.transaction((list: readonly CismWeeklyRecordRow[]) => {
      for (const r of list) {
        stmt.run(
          `${r.teacher_id}|${r.month}|${r.week_index}`,
          r.teacher_id,
          r.month,
          r.week_index,
          r.lesson_date,
          r.entry_count,
          r.summary_sha256,
          observedAt,
        );
      }
    });
    tx(rows);
  }

  upsertPrestudySnapshots(rows: readonly PrestudySnapshotRow[]): void {
    const observedAt = formatIsoTimestamp(this.#now());
    const stmt = this.#db.query(
      `INSERT OR REPLACE INTO object_prestudy_snapshot
       (pk, student_id, prestudy_key, analysis_key, status, video_expired, has_ai_report, score, lesson_date, teacher_id, observed_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    const tx = this.#db.transaction((list: readonly PrestudySnapshotRow[]) => {
      for (const r of list) {
        stmt.run(
          `${r.student_id}|${r.prestudy_key}`,
          r.student_id,
          r.prestudy_key,
          r.analysis_key,
          r.status,
          r.video_expired ? 1 : 0,
          r.has_ai_report ? 1 : 0,
          r.score,
          r.lesson_date,
          r.teacher_id,
          observedAt,
        );
      }
    });
    tx(rows);
  }

  upsertAttendanceSnapshots(rows: readonly AttendanceSnapshotRow[]): void {
    const observedAt = formatIsoTimestamp(this.#now());
    const stmt = this.#db.query(
      `INSERT OR REPLACE INTO object_attendance_snapshot
       (pk, student_id, lesson_date, attendance_code, attendance_label, group_label, teacher_id, observed_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    const tx = this.#db.transaction((list: readonly AttendanceSnapshotRow[]) => {
      for (const r of list) {
        stmt.run(
          `${r.student_id}|${r.lesson_date}`,
          r.student_id,
          r.lesson_date,
          r.attendance_code,
          r.attendance_label,
          r.group_label,
          r.teacher_id,
          observedAt,
        );
      }
    });
    tx(rows);
  }

  upsertRegisteredBooks(
    rows: readonly {
      student_id: string;
      book_no: string;
      book_label: string;
      course_key: string;
      binding_ordinal: number;
      hint?: string | null;
    }[],
  ): void {
    const observedAt = formatIsoTimestamp(this.#now());
    const stmt = this.#db.query(
      `INSERT OR REPLACE INTO object_registered_book
       (pk, student_id, book_no, book_label, course_key, binding_ordinal, hint, observed_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    const tx = this.#db.transaction(
      (
        list: readonly {
          student_id: string;
          book_no: string;
          book_label: string;
          course_key: string;
          binding_ordinal: number;
          hint?: string | null;
        }[],
      ) => {
        for (const r of list) {
          stmt.run(
            `${r.student_id}|${r.book_no}`,
            r.student_id,
            r.book_no,
            r.book_label,
            r.course_key,
            r.binding_ordinal,
            r.hint ?? null,
            observedAt,
          );
        }
      },
    );
    tx(rows);
  }

  upsertSectionAttempts(
    rows: readonly {
      key: string;
      student_id: string;
      book: string;
      book_no: string;
      book_book_label: string;
      index_ordinal: number;
      source_title: string;
      source_date_literal?: string | null;
      source_date_precision: string;
      correct_count?: number | null;
      item_count?: number | null;
      graded: boolean;
      wrong_ordinals?: string | null;
    }[],
  ): void {
    const observedAt = formatIsoTimestamp(this.#now());
    const stmt = this.#db.query(
      `INSERT OR REPLACE INTO object_section_attempt
       (pk, student_id, book, book_no, book_book_label, index_ordinal, source_title, source_date_literal,
        source_date_precision, correct_count, item_count, graded, wrong_ordinals, observed_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    const tx = this.#db.transaction((list: typeof rows) => {
      for (const r of list) {
        stmt.run(
          r.key,
          r.student_id,
          r.book,
          r.book_no,
          r.book_book_label,
          r.index_ordinal,
          r.source_title,
          r.source_date_literal ?? null,
          r.source_date_precision,
          r.correct_count ?? null,
          r.item_count ?? null,
          r.graded ? 1 : 0,
          r.wrong_ordinals ?? null,
          observedAt,
        );
      }
    });
    tx(rows);
  }

  // ---- P0 Item Card Persistence & Hash-Bound Tags (specs/edu-ops/item-cache-and-routing.md) ----

  getActiveItemCard(lectureKey: string, variant: string): ItemCardRow | null {
    const row = this.#db
      .query(
        `SELECT lecture_key, variant, card_sha256, bytes, fetched_at, superseded_at
         FROM item_card
         WHERE lecture_key = ? AND variant = ? AND superseded_at IS NULL
         ORDER BY fetched_at DESC
         LIMIT 1`,
      )
      .get(lectureKey, variant) as ItemCardRow | null;
    return row ?? null;
  }

  listItemCards(lectureKey: string, variant: string): ItemCardRow[] {
    return this.#db
      .query(
        `SELECT lecture_key, variant, card_sha256, bytes, fetched_at, superseded_at
         FROM item_card
         WHERE lecture_key = ? AND variant = ?
         ORDER BY fetched_at DESC, card_sha256 ASC`,
      )
      .all(lectureKey, variant) as ItemCardRow[];
  }

  /**
   * Records an item_card row. If a different hash is currently active for (lecture_key, variant),
   * sets `superseded_at` on the prior active row without deleting prior rows or prior tags.
   */
  recordItemCard(params: {
    lectureKey: string;
    variant: string;
    cardSha256: string;
    bytes: number;
    fetchedAt: string;
    preserveActive?: boolean;
  }): { inserted: boolean; superseded: number } {
    const tx = this.#db.transaction((): { inserted: boolean; superseded: number } => {
      if (params.preserveActive) {
        const activeOther = this.#db
          .query(
            `SELECT card_sha256 FROM item_card
             WHERE lecture_key = ? AND variant = ? AND superseded_at IS NULL AND card_sha256 <> ?
             LIMIT 1`,
          )
          .get(params.lectureKey, params.variant, params.cardSha256) as { card_sha256: string } | null;
        if (activeOther) {
          const ins = this.#db
            .query(
              `INSERT OR IGNORE INTO item_card (lecture_key, variant, card_sha256, bytes, fetched_at, superseded_at)
               VALUES (?, ?, ?, ?, ?, ?)`,
            )
            .run(params.lectureKey, params.variant, params.cardSha256, params.bytes, params.fetchedAt, params.fetchedAt);
          return { inserted: ins.changes > 0, superseded: 0 };
        }
        const existing = this.#db
          .query(
            `SELECT 1 FROM item_card
             WHERE lecture_key = ? AND variant = ? AND card_sha256 = ?`,
          )
          .get(params.lectureKey, params.variant, params.cardSha256);
        if (existing) {
          return { inserted: false, superseded: 0 };
        }
        this.#db
          .query(
            `INSERT INTO item_card (lecture_key, variant, card_sha256, bytes, fetched_at, superseded_at)
             VALUES (?, ?, ?, ?, ?, NULL)`,
          )
          .run(params.lectureKey, params.variant, params.cardSha256, params.bytes, params.fetchedAt);
        return { inserted: true, superseded: 0 };
      }
      const supRes = this.#db
        .query(
          `UPDATE item_card
           SET superseded_at = ?
           WHERE lecture_key = ? AND variant = ? AND superseded_at IS NULL AND card_sha256 <> ?`,
        )
        .run(params.fetchedAt, params.lectureKey, params.variant, params.cardSha256);
      const existing = this.#db
        .query(
          `SELECT superseded_at FROM item_card
           WHERE lecture_key = ? AND variant = ? AND card_sha256 = ?`,
        )
        .get(params.lectureKey, params.variant, params.cardSha256) as { superseded_at: string | null } | null;
      if (existing) {
        if (existing.superseded_at !== null) {
          this.#db
            .query(
              `UPDATE item_card SET superseded_at = NULL, fetched_at = ?, bytes = ?
               WHERE lecture_key = ? AND variant = ? AND card_sha256 = ?`,
            )
            .run(params.fetchedAt, params.bytes, params.lectureKey, params.variant, params.cardSha256);
        }
        return { inserted: false, superseded: supRes.changes };
      }
      this.#db
        .query(
          `INSERT INTO item_card (lecture_key, variant, card_sha256, bytes, fetched_at, superseded_at)
           VALUES (?, ?, ?, ?, ?, NULL)`,
        )
        .run(params.lectureKey, params.variant, params.cardSha256, params.bytes, params.fetchedAt);
      return { inserted: true, superseded: supRes.changes };
    });
    return tx();
  }

  /** Strictly reads v4 item_bank_text envelopes only (R6). */
  listV4ItemTextRows(): Array<{ cacheKey: string; lectureKey: string; variant: string; payload: unknown }> {
    const rows = this.#db
      .query(
        `SELECT cache_key, payload_json
         FROM cache_payload_envelope
         WHERE entity_kind = 'item_bank_text' AND cache_key LIKE 'item_bank:text:v4:%'
         ORDER BY cache_key ASC`,
      )
      .all() as Array<{ cache_key: string; payload_json: string }>;
    const keyRe = /^item_bank:text:v4:([1-9][0-9]{0,8}):(obj|sbj|des)$/;
    const out: Array<{ cacheKey: string; lectureKey: string; variant: string; payload: unknown }> = [];
    for (const r of rows) {
      const m = keyRe.exec(r.cache_key);
      if (!m) continue;
      try {
        out.push({
          cacheKey: r.cache_key,
          lectureKey: m[1]!,
          variant: m[2]!,
          payload: JSON.parse(r.payload_json),
        });
      } catch {
        // Skip malformed envelope JSON.
      }
    }
    return out;
  }

  getV4ItemTextCardSha(lectureKey: string, variant: string): string | null {
    const row = this.#db
      .query(
        `SELECT payload_json
         FROM cache_payload_envelope
         WHERE entity_kind = 'item_bank_text' AND cache_key = ?`,
      )
      .get(`item_bank:text:v4:${lectureKey}:${variant}`) as { payload_json: string } | null;
    if (!row) return null;
    try {
      const parsed = JSON.parse(row.payload_json) as Record<string, unknown>;
      return typeof parsed.cardSha256 === 'string' && parsed.cardSha256.length > 0 ? parsed.cardSha256 : null;
    } catch {
      return null;
    }
  }

  /**
   * Atomically replaces `status = 'rule'` rows for one (lecture_key, variant, card_sha256)
   * and uses INSERT OR IGNORE for ALL recomputed `rule` and `unconfirmed` rows so existing
   * reviewed rows sharing the same PK are never overwritten or deleted (R7 + PR #407 note #4).
   */
  replaceRuleTagsAtomic(
    lectureKey: string,
    variant: string,
    cardSha256: string,
    rows: readonly ItemTagRow[],
  ): { deleted: number; insertedRule: number; insertedUnconfirmed: number; netChanges: number } {
    const tx = this.#db.transaction(() => {
      const snap = () =>
        new Set(
          (
            this.#db
              .query(
                `SELECT tag, value, status FROM item_tag
                 WHERE lecture_key = ? AND variant = ? AND card_sha256 = ?`,
              )
              .all(lectureKey, variant, cardSha256) as Array<{ tag: string; value: string; status: string }>
          ).map((r) => `${r.tag}|${r.value}|${r.status}`),
        );
      const before = snap();
      const del = this.#db
        .query(
          `DELETE FROM item_tag
           WHERE lecture_key = ? AND variant = ? AND card_sha256 = ? AND status = 'rule'`,
        )
        .run(lectureKey, variant, cardSha256);
      const ins = this.#db.query(
        `INSERT OR IGNORE INTO item_tag
         (lecture_key, variant, card_sha256, tag, value, status, method, method_version, evidence, verified_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      let insertedRule = 0;
      let insertedUnconfirmed = 0;
      for (const r of rows) {
        const res = ins.run(
          r.lecture_key,
          r.variant,
          r.card_sha256,
          r.tag,
          r.value,
          r.status,
          r.method,
          r.method_version,
          r.evidence,
          r.verified_at,
        );
        if (res.changes > 0) {
          if (r.status === 'rule') insertedRule++;
          else insertedUnconfirmed++;
        }
      }
      const after = snap();
      let netChanges = 0;
      for (const k of before) if (!after.has(k)) netChanges++;
      for (const k of after) if (!before.has(k)) netChanges++;
      return { deleted: del.changes, insertedRule, insertedUnconfirmed, netChanges };
    });
    return tx();
  }

  /** Run multiple SQLite writes atomically inside a single transaction. */
  runInTransaction<T>(fn: () => T): T {
    return this.#db.transaction(fn)();
  }

  insertItemTagIfAbsent(row: ItemTagRow): boolean {
    const res = this.#db
      .query(
        `INSERT OR IGNORE INTO item_tag
         (lecture_key, variant, card_sha256, tag, value, status, method, method_version, evidence, verified_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        row.lecture_key,
        row.variant,
        row.card_sha256,
        row.tag,
        row.value,
        row.status,
        row.method,
        row.method_version,
        row.evidence,
        row.verified_at,
      );
    return res.changes > 0;
  }

  upsertItemTag(row: ItemTagRow): void {
    this.#db
      .query(
        `INSERT OR REPLACE INTO item_tag
         (lecture_key, variant, card_sha256, tag, value, status, method, method_version, evidence, verified_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        row.lecture_key,
        row.variant,
        row.card_sha256,
        row.tag,
        row.value,
        row.status,
        row.method,
        row.method_version,
        row.evidence,
        row.verified_at,
      );
  }

  listItemTagsForItem(lectureKey: string, variant: string): ItemTagRow[] {
    return this.#db
      .query(
        `SELECT lecture_key, variant, card_sha256, tag, value, status, method, method_version, evidence, verified_at
         FROM item_tag
         WHERE lecture_key = ? AND variant = ?
         ORDER BY tag ASC, value ASC, verified_at DESC`,
      )
      .all(lectureKey, variant) as ItemTagRow[];
  }

  listAllItemTags(): ItemTagRow[] {
    return this.#db
      .query(
        `SELECT lecture_key, variant, card_sha256, tag, value, status, method, method_version, evidence, verified_at
         FROM item_tag
         ORDER BY lecture_key ASC, variant ASC, tag ASC, value ASC`,
      )
      .all() as ItemTagRow[];
  }

  /**
   * Extracts cached student names from `cache_payload_envelope` rows with prefix `student:` (R8).
   * Scans `student.studentName` on `mode: 'show'` and `user_name` across `students`, `todayClass`,
   * and `reservedStudents` on BOTH `mode: 'list'` and `mode: 'show'` envelopes (PR #407 note #3).
   */
  extractCachedStudentNames(): { coverage: 'none' | 'envelopes'; names: string[] } {
    const rows = this.#db
      .query(
        `SELECT payload_json
         FROM cache_payload_envelope
         WHERE cache_key LIKE 'student:%'`,
      )
      .all() as Array<{ payload_json: string }>;
    if (rows.length === 0) return { coverage: 'none', names: [] };

    const names = new Set<string>();
    const add = (raw: unknown): void => {
      if (typeof raw !== 'string') return;
      const norm = raw.normalize('NFC').replace(/\s+/g, '');
      if (norm.length >= 2) names.add(norm);
    };
    const scanList = (list: unknown): void => {
      if (!Array.isArray(list)) return;
      for (const entry of list) {
        if (entry === null || typeof entry !== 'object') continue;
        const r = entry as Record<string, unknown>;
        add(r.user_name);
        add(r.student_name);
        add(r.studentName);
      }
    };
    for (const row of rows) {
      let parsed: unknown;
      try {
        parsed = JSON.parse(row.payload_json);
      } catch {
        continue;
      }
      if (parsed === null || typeof parsed !== 'object') continue;
      const p = parsed as Record<string, unknown>;
      if (p.student && typeof p.student === 'object') {
        add((p.student as Record<string, unknown>).studentName);
      }
      scanList(p.students);
      scanList(p.todayClass);
      scanList(p.reservedStudents);
    }
    return { coverage: 'envelopes', names: [...names] };
  }

  /** Returns all cached lecture keys known to belong to unit cl3/cl4 (offline lookup). */
  keysInItemBankUnit(unitKey: string): Set<string> {
    const out = new Set<string>();
    const dbRows = this.#db
      .query(
        `SELECT lecture_key FROM object_item_bank_entry
         WHERE (cl3 = ? OR cl4 = ?) AND lecture_key IS NOT NULL AND lecture_key != ''`,
      )
      .all(unitKey, unitKey) as Array<{ lecture_key: string }>;
    for (const r of dbRows) out.add(r.lecture_key);

    const listKeyRe = /^item_bank:list:(\d+)_(\d+)_(\d+)_(\d+)_pat\d+_p\d+$/;
    for (const key of this.listEnvelopeKeys('item_bank:list:')) {
      const m = listKeyRe.exec(key);
      if (!m) continue;
      if (m[3] !== unitKey && m[4] !== unitKey) continue;
      const payload = this.getEnvelope<{ allItems?: Array<{ lectureKey?: unknown }> }>(key)?.payload;
      for (const item of payload?.allItems ?? []) {
        const lk = item.lectureKey != null ? String(item.lectureKey) : '';
        if (lk) out.add(lk);
      }
    }
    return out;
  }
}
