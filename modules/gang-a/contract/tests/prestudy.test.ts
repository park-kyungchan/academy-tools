/** R97: pre-study films in evidence — trim, window, failure, byte bound, and unchanged homework_check draft. */
import { expect, test } from "bun:test";
import { canonical } from "../canonical.ts";
import { HOMEWORK, PUPILS } from "../invented/class.ts";
import { draftOf, drawn } from "../job/drawn.ts";
import { jobOf } from "../job/registry.ts";
import { addDays } from "../rules.ts";
import { evidenceFailed, evidenceOf, evidenceSchema, PRESTUDY_DAYS, PRESTUDY_MOST, trimPrestudy } from "../rules/evidence.ts";
import type { StoredObject } from "../store/memory.ts";

const hw: { key: string; revision: string; props: Record<string, unknown> } = {
  key: HOMEWORK.vega,
  revision: "r1",
  props: {
    text: "- 2026-12-28까지\n1. Factors 예습 및 예습영상 업로드",
    state: "given",
    given_on: "2026-12-21",
    due_on: "2026-12-28",
    units: [{ type: "book_unit", native_key: "ZZ01|11" }],
    parts: [{ line: 0, on: "book_unit", key: "ZZ01|11", how: "preview_video" }],
  },
};
const sitting = (i: number): StoredObject => ({
  key: `lms:93000000${String(i).padStart(4, "0")}`,
  revision: "1/1",
  props: { label: `Synthetic sitting ${i} `.repeat(8), kind: "section", source: "lms", date_state: "known", taken_on: "2026-12-23", items_total: 10, items_wrong: 0, try_state: "first" },
});

test("R97 (d) trimPrestudy keeps only the last 60 days, newest first, at most 40", () => {
  const today = "2026-12-28";
  const films = [
    { key: "1", on: addDays(today, -PRESTUDY_DAYS - 1), name: "too old", looked_at: false },
    { key: "2", on: addDays(today, -PRESTUDY_DAYS), name: "on cutoff", looked_at: true },
    ...Array.from({ length: 45 }, (_, i) => ({ key: String(100 + i), on: addDays(today, -i), name: `film ${i}`, looked_at: i % 2 === 0 })),
  ];
  const cut = trimPrestudy(films, today);
  expect(cut.films).toHaveLength(PRESTUDY_MOST);
  expect(cut.films[0]!.on).toBe(today);
  expect(cut.films.some((f) => f.key === "1")).toBe(false);
  expect(cut.films.at(-1)!.on).toBe(addDays(today, -(PRESTUDY_MOST - 1)));
  expect(cut.cut_on).toBe(addDays(today, -PRESTUDY_MOST));
  const whole = trimPrestudy(films.slice(2, 4), today);
  expect("cut_on" in whole).toBe(false);
});

test("R97 (e)(f) evidence.films keeps on >= given_on newest first, marks on_the_day, handles never-read and newer failure", () => {
  const never = evidenceOf({ homework: hw, sittings: [], answers: [], book: [], reading: { at: "2026-12-28T05:00:00Z" }, today: "2026-12-28", whole: true });
  expect(evidenceSchema.parse(never).films).toEqual({ as_of: null, list: [] });

  const ev = evidenceOf({
    homework: hw, sittings: [], answers: [], book: [], reading: { at: "2026-12-28T05:00:00Z" },
    prestudy: {
      at: "2026-12-26T05:00:00Z",
      copy: true,
      failed: "lms_down",
      films: [
        { key: "10", on: "2026-12-20", name: "Before", looked_at: true },
        { key: "11", on: "2026-12-21", name: "On giving day", looked_at: false },
        { key: "12", on: "2026-12-23", name: "After", looked_at: true },
      ],
    },
    today: "2026-12-28", whole: true,
  });
  expect(ev.films).toEqual({
    as_of: "2026-12-26T05:00:00Z",
    copy: true,
    failed: "lms_down",
    list: [
      { key: "12", on: "2026-12-23", name: "After", looked_at: true },
      { key: "11", on: "2026-12-21", name: "On giving day", looked_at: false, on_the_day: true },
    ],
  });

  const failed = evidenceFailed({ homework: hw, reading: null, prestudy: { at: "2026-12-26T05:00:00Z", unreadable: 1, films: [{ key: "12", on: "2026-12-23", name: "After", looked_at: false }] }, code: "timeout" });
  expect(failed.films).toEqual({ as_of: "2026-12-26T05:00:00Z", unreadable: 1, list: [{ key: "12", on: "2026-12-23", name: "After", looked_at: false }] });
});

test("R97 (g) byte budget cuts sittings first (whole: false), then oldest films (more: true; whole stays true without sittings)", () => {
  const longFilms = Array.from({ length: 40 }, (_, i) => ({
    key: String(200 + i),
    on: addDays("2026-12-28", -(i % 6)),
    name: "가".repeat(95),
    looked_at: false,
  }));
  const sittingsFirst = evidenceOf({
    homework: hw, sittings: Array.from({ length: 200 }, (_, i) => sitting(i + 1)), answers: [], book: [],
    reading: { at: "2026-12-28T05:00:00Z" }, prestudy: { at: "2026-12-28T05:00:00Z", films: longFilms }, today: "2026-12-28", whole: true,
  });
  expect(sittingsFirst.whole).toBe(false);
  expect(sittingsFirst.sittings.length).toBeLessThan(200);
  expect(sittingsFirst.films!.list.length).toBeGreaterThan(0);

  const hugeFilms = Array.from({ length: 70 }, (_, i) => ({
    key: String(300 + i),
    on: i < 35 ? "2026-12-22" : "2026-12-27",
    name: "나".repeat(95),
    looked_at: false,
  }));
  const filmsOnly = evidenceOf({
    homework: hw, sittings: [], answers: [], book: [],
    reading: { at: "2026-12-28T05:00:00Z" }, prestudy: { at: "2026-12-28T05:00:00Z", films: hugeFilms }, today: "2026-12-28", whole: true,
  });
  expect(filmsOnly.whole).toBe(true);
  expect(filmsOnly.films!.more).toBe(true);
  expect(filmsOnly.films!.list.length).toBeLessThan(hugeFilms.length);
  expect(filmsOnly.films!.list[0]!.on).toBe("2026-12-27");
});

test("R97 (h) homework_check draft is byte for byte the same with and without films", () => {
  const j = jobOf("homework_check")!;
  const input = { student: PUPILS.vega.key, homework: HOMEWORK.vega, day: "2026-12-28" };
  const baseFacts = { homework: hw, board: [], book: [] };
  const withoutFilms = { ...baseFacts, evidence: { as_of: "2026-12-28T05:00:00Z", whole: true, given_on: "2026-12-21", units: [], sittings: [] } };
  const withFilms = { ...baseFacts, evidence: { ...withoutFilms.evidence, films: { as_of: "2026-12-28T05:00:00Z", list: [{ key: "500001", on: "2026-12-23", name: "1-7 Synthetic Unit", looked_at: true }] } } };
  expect(canonical(draftOf(j, input, withFilms, {}))).toBe(canonical(draftOf(j, input, withoutFilms, {})));
  expect(canonical(drawn(j, input, withFilms, {}))).toBe(canonical(drawn(j, input, withoutFilms, {})));
});

test("R97 without a preview_video part, evidenceOf and evidenceFailed omit films even when prestudy has data", () => {
  const prestudy = { at: "2026-12-26T05:00:00Z", films: [{ key: "12", on: "2026-12-23", name: "After", looked_at: true }] };
  const variants = [
    { ...hw, props: { ...hw.props, parts: undefined } },
    { ...hw, props: { ...hw.props, parts: [{ line: 0, on: "book_unit", key: "ZZ01|11", how: "solve" }] } },
    { ...hw, props: { ...hw.props, parts: [{ line: 0, on: "book_unit", key: "ZZ01|11", how: "preview" }] } },
    { ...hw, props: { ...hw.props, parts: [{ line: 0, on: "book_unit", key: "preview_video", how: "solve" }] } },
    { ...hw, props: { ...hw.props, given_on: undefined, parts: [{ line: 0, on: "book_unit", key: "ZZ01|11", how: "solve" }] } },
  ];
  for (const h of variants) {
    const built = evidenceOf({ homework: h, sittings: [], answers: [], book: [], reading: { at: "2026-12-28T05:00:00Z" }, prestudy, today: "2026-12-28", whole: true });
    expect("films" in built).toBe(false);
    expect(evidenceSchema.parse(built).films).toBeUndefined();
    const failed = evidenceFailed({ homework: h, reading: null, prestudy, code: "timeout" });
    expect("films" in failed).toBe(false);
    expect(evidenceSchema.parse(failed).films).toBeUndefined();
  }
});

test("R97 (d)(g) cut_on sets more: true on evidenceOf and evidenceFailed when cut_on >= given_on, including empty lists", () => {
  const today = "2026-12-28";
  const hwOld = { ...hw, props: { ...hw.props, given_on: addDays(today, -70) } };
  const oldTrim = trimPrestudy([{ key: "1", on: addDays(today, -65), name: "Old film", looked_at: false }], today);
  expect(oldTrim).toEqual({ films: [], cut_on: addDays(today, -65) });
  const preOld = { at: "2026-12-28T05:00:00Z", ...oldTrim };
  expect(evidenceOf({ homework: hwOld, sittings: [], answers: [], book: [], reading: { at: "2026-12-28T05:00:00Z" }, prestudy: preOld, today, whole: true }).films)
    .toEqual({ as_of: "2026-12-28T05:00:00Z", list: [], more: true });
  expect(evidenceFailed({ homework: hwOld, reading: null, prestudy: preOld, code: "timeout" }).films)
    .toEqual({ as_of: "2026-12-28T05:00:00Z", list: [], more: true });

  const hwSince = { ...hw, props: { ...hw.props, given_on: addDays(today, -50) } };
  const films41 = Array.from({ length: 41 }, (_, i) => ({ key: String(600 + i), on: addDays(today, -i), name: `Film ${i}`, looked_at: false }));
  const trim41 = trimPrestudy(films41, today);
  expect(trim41.films).toHaveLength(PRESTUDY_MOST);
  expect(trim41.cut_on).toBe(addDays(today, -40));
  const pre41 = { at: "2026-12-28T05:00:00Z", ...trim41 };
  const ev41 = evidenceOf({ homework: hwSince, sittings: [], answers: [], book: [], reading: { at: "2026-12-28T05:00:00Z" }, prestudy: pre41, today, whole: true });
  expect(ev41.films!.list).toHaveLength(PRESTUDY_MOST);
  expect(ev41.films!.more).toBe(true);
  const fail41 = evidenceFailed({ homework: hwSince, reading: null, prestudy: pre41, code: "timeout" });
  expect(fail41.films!.list).toHaveLength(PRESTUDY_MOST);
  expect(fail41.films!.more).toBe(true);

  const hwRecent = { ...hw, props: { ...hw.props, given_on: addDays(today, -10) } };
  const preBefore = { at: "2026-12-28T05:00:00Z", films: [], cut_on: addDays(today, -11) };
  expect(evidenceOf({ homework: hwRecent, sittings: [], answers: [], book: [], reading: { at: "2026-12-28T05:00:00Z" }, prestudy: preBefore, today, whole: true }).films?.more).toBeUndefined();
  expect(evidenceFailed({ homework: hwRecent, reading: null, prestudy: preBefore, code: "timeout" }).films?.more).toBeUndefined();

  const preSameDay = { at: "2026-12-28T05:00:00Z", films: [], cut_on: addDays(today, -10) };
  expect(evidenceOf({ homework: hwRecent, sittings: [], answers: [], book: [], reading: { at: "2026-12-28T05:00:00Z" }, prestudy: preSameDay, today, whole: true }).films?.more).toBe(true);
});
