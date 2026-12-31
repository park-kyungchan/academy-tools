/** The lasting memo of a pupil (`data.studentMemo` of `edu-ops dailyrecord get`) neither changes a record's digest nor reaches a reading on disk. */
import { expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { rowOf } from "../../contract/job/parts.ts";
import { stripStudentMemoFromReading } from "../readings.ts";
import { rowsDigest } from "../wall.ts";

const DATE = "2099-01-05";

test('gang-a rowOf ignores studentMemo and rehearsal reading stripper removes it', () => {
  const base = {
    records: [
      {
        lessonDate: DATE,
        recordStatus: 'observed',
        reportState: 'not_created',
        reportSeq: null,
        teacherKey: "990001",
        recordKey: '5501',
        membershipKey: '3101',
        fields: [
          { field: 'attendance', value: 'Y' },
          { field: 'progress', value: 'Unit 1-1' },
          { field: 'homework', value: 'Page 1-2' },
          { field: 'lessonMemo', value: 'Lesson note.' },
          { field: 'dailyTestAssessment', value: '0' },
          { field: 'previousHomeworkAssessment', value: '4' },
        ],
      },
    ],
  };
  const withMemo = {
    ...base,
    studentMemo: {
      state: 'read',
      audience: 'teacher',
      observedAt: "2099-01-05T09:00:00.000Z",
      courses: [{ courseKey: '3001', course: 'Math A', value: 'SYNTH_MEMO_ONLY', control: 'textarea' }],
    },
  };
  expect(rowOf(withMemo, DATE)).toEqual(rowOf(base, DATE));

  const strippedGet = stripStudentMemoFromReading(JSON.stringify({ ok: true, status: 'ok', command: 'dailyrecord get', data: withMemo }) + '\n');
  expect(strippedGet).not.toContain('studentMemo');
  expect(strippedGet).not.toContain('SYNTH_MEMO_ONLY');
  expect(strippedGet.endsWith('\n')).toBe(true);

  const strippedBrief = stripStudentMemoFromReading(JSON.stringify({ ok: true, status: 'ok', command: 'brief', data: { dailyRecord: withMemo } }));
  expect(strippedBrief).not.toContain('studentMemo');
  expect(strippedBrief).not.toContain('SYNTH_MEMO_ONLY');
});

test('rehearsal rowsDigest leaves studentMemo out while still detecting record edits', () => {
  const baseRow = {
    records: [{ lessonDate: DATE, recordStatus: 'observed', fields: [{ field: 'progress', value: 'Unit 1' }] }],
  };
  const before = {
    [`${DATE}|pupil-a`]: {
      ...baseRow,
      studentMemo: {
        state: 'read',
        audience: 'teacher',
        observedAt: '2099-01-05T09:00:00.000Z',
        courses: [{ courseKey: '3001', course: 'Math A', value: 'MEMO_BEFORE', control: 'textarea' }],
      },
    },
  };
  const afterMemoOnly = {
    [`${DATE}|pupil-a`]: {
      ...baseRow,
      studentMemo: {
        state: 'read',
        audience: 'teacher',
        observedAt: '2099-01-05T10:00:00.000Z',
        courses: [{ courseKey: '3001', course: 'Math A', value: 'MEMO_AFTER', control: 'textarea' }],
      },
    },
  };
  const afterRecordEdit = {
    [`${DATE}|pupil-a`]: {
      records: [{ lessonDate: DATE, recordStatus: 'observed', fields: [{ field: 'progress', value: 'Unit 2' }] }],
    },
  };
  expect(rowsDigest(before)).toBe(rowsDigest(afterMemoOnly));
  expect(rowsDigest(before)).not.toBe(rowsDigest(afterRecordEdit));
});

test('contract/recordings/real.ts writes no studentMemo to real.jsonl', () => {
  const work = mkdtempSync(join(tmpdir(), 'ga-real-memo-'));
  const binDir = join(work, 'bin');
  const outDir = join(work, 'out');
  try {
    const stubEduOps = join(binDir, 'edu-ops');
    const callsPath = join(work, 'calls.json');
    const secretMemo = 'SYNTH_REAL_JSONL_MEMO_6677';
    const fakeAnswer = {
      ok: true,
      status: 'ok',
      command: 'dailyrecord get',
      data: {
        records: [],
        studentMemo: {
          state: 'read',
          audience: 'teacher',
          observedAt: '2099-01-05T09:00:00.000Z',
          courses: [{ courseKey: '3001', course: 'Math A', value: secretMemo, control: 'textarea' }],
        },
      },
    };
    mkdirSync(binDir, { recursive: true });
    writeFileSync(stubEduOps, `#!/bin/sh\nprintf '%s\\n' '${JSON.stringify(fakeAnswer)}'\n`);
    chmodSync(stubEduOps, 0o755);
    writeFileSync(
      callsPath,
      JSON.stringify([{ op: 'dailyrecord.get', input: { student: '77001', day: DATE }, about: 'memo strip check' }]),
    );
    const script = resolve(import.meta.dir, '../../contract/recordings/real.ts');
    const proc = Bun.spawnSync([process.execPath, script, callsPath, outDir], {
      env: { ...process.env, PATH: `${binDir}:${process.env.PATH ?? ''}` },
      stdout: 'pipe',
      stderr: 'pipe',
    });
    expect(proc.exitCode).toBe(0);
    const line = readFileSync(join(outDir, 'real.jsonl'), 'utf8');
    expect(line.trim().length).toBeGreaterThan(0);
    expect(line).not.toContain('studentMemo');
    expect(line).not.toContain(secretMemo);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
});
