import { describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { PUPILS, TODAY } from "../../contract/invented/class.ts";
import { compareRecords, emptyRecord, type DayCompareInput } from "../compare.ts";
import {
  JUDGE_RULE,
  buildPairs,
  judgeRuleDigest,
  type JudgeAnswer,
  type JudgePairItem,
  type JudgeRuleEntry,
} from "../judge.ts";
import { main as mainCli } from "../main.ts";

const SPEC_PATH = resolve(import.meta.dir, "../../../../specs/gang-a/rehearsal.md");
const MAIN_PATH = resolve(import.meta.dir, "../main.ts");
const JUDGE_PATH = resolve(import.meta.dir, "../judge.ts");

const withTmp = async (name: string, fn: (dir: string) => void | Promise<void>): Promise<void> => {
  const dir = mkdtempSync(join(tmpdir(), `gang-a-f1g-${name}-`));
  try { await fn(dir); } finally { rmSync(dir, { recursive: true, force: true }); }
};

function parseJsonLines(text: string): { name: string; value: unknown; limit: unknown; ok: boolean | null; engine: string }[] {
  return text.trim().split("\n").filter(Boolean).map((l) => JSON.parse(l));
}

function parseF4RuleTableFromSpec(md: string): JudgeRuleEntry[] {
  const f4Line = md.split(/\r?\n/).findIndex((l) => l.startsWith("- F4:"));
  if (f4Line < 0) throw new Error("F4 section not found in rehearsal.md");
  const lines = md.split(/\r?\n/).slice(f4Line + 1);
  const rows: JudgeRuleEntry[] = [];
  let inTable = false;
  for (const raw of lines) {
    if (raw.startsWith("- F5:") || raw.startsWith("## ")) break;
    const line = raw.trim();
    if (!line.startsWith("|")) {
      if (inTable) break;
      continue;
    }
    inTable = true;
    const cols = line.split("|").slice(1, -1).map((c) => c.trim());
    if (cols.length !== 3) continue;
    if (cols[0] === "id" || /^-+$/.test(cols[0]!)) continue;
    rows.push({
      id: cols[0]!.replace(/^`|`$/g, ""),
      kind: cols[1]!.replace(/^`|`$/g, "") as "same" | "different",
      fact: cols[2]!,
    });
  }
  return rows;
}

function realisticFixture(): DayCompareInput[] {
  return [
    {
      day: TODAY,
      pupil: PUPILS.vega.lms,
      A: {
        ...emptyRecord(),
        attendance: "Y",
        progress: [
          "- Orrery 1-1, 1단원 DailyTest 기본 80점 완료",
          "- Orrery 1-1, 1단원 DailyTest 오답 3, 7번",
          "- Orrery 1-1, 1-2 진행 중",
        ].join("\n"),
        homework: [
          "- 2027-01-18까지",
          "- 1-2 8문항",
          "- 오답 4, 9번 다시 풀기",
        ].join("\n"),
        lessonMemo: [
          "- 집중도 좋음",
          "- 다음 시간 질문 예정",
        ].join("\n"),
      },
      S: {
        ...emptyRecord(),
        attendance: "Y",
        progress: [
          "- Orrery 1-1, 1단원 기본 DailyTest 80점 완료",
          "- Orrery 1-1, 1단원 DailyTest 오답 3, 7, 10번",
          "- Orrery 1-1, 1-3 완료",
          "- Orrery 1-1, 1단원 DailyTest 기본 90점",
        ].join("\n"),
        homework: [
          "- 2027-01-18까지",
          "- 1-2 10문항",
          "- 오답 4, 11번 다시 풀기",
        ].join("\n"),
        lessonMemo: [
          "- 집중도 아주 좋음",
          "- 다음 시간 질문 예정",
        ].join("\n"),
      },
      T: emptyRecord(),
      decisions: [],
      results: [],
      askedDraft: true,
    },
    {
      day: TODAY,
      pupil: PUPILS.rigel.lms,
      A: {
        ...emptyRecord(),
        attendance: "Y",
        progress: [
          "- Orrery 1-1, 2단원 DailyTest 기본 70점",
          "- Orrery 1-1, 2단원 DailyTest 오답 2, 5번",
          "- Orrery 1-1, 2-1 완료",
        ].join("\n"),
        homework: [
          "- 2027-01-20까지",
          "- 2-1 6문항",
        ].join("\n"),
        lessonMemo: [
          "- 풀이 속도 향상",
          "- 숙제 확인 완료",
          "- 학부모 안내 완료",
        ].join("\n"),
      },
      S: {
        ...emptyRecord(),
        attendance: "Y",
        progress: [
          "- Orrery 1-1, 2단원 DailyTest 발전 70점",
          "- Orrery 1-1, 2단원 DailyTest 오답 2, 6번",
          "- Orrery 1-1, 2-2 완료",
        ].join("\n"),
        homework: [
          "- 2027-01-22까지",
          "- 2-1 8문항",
        ].join("\n"),
        lessonMemo: [
          "- 풀이 속도 빠름",
          "- 숙제 확인 완료",
        ].join("\n"),
      },
      T: emptyRecord(),
      decisions: [],
      results: [],
      askedDraft: true,
    },
  ];
}

describe("F1g rule 1: rule table entries, score wording, and items mutation", () => {
  test("JUDGE_RULE and F4 table add items, paper, whom after count and update score_wording and score", () => {
    const spec = readFileSync(SPEC_PATH, "utf8");
    const parsed = parseF4RuleTableFromSpec(spec);
    expect(parsed).toEqual([...JUDGE_RULE]);

    const ids = JUDGE_RULE.map((r) => r.id);
    const countIdx = ids.indexOf("count");
    expect(countIdx).toBeGreaterThan(-1);
    expect(ids.slice(countIdx + 1, countIdx + 4)).toEqual(["items", "paper", "whom"]);

    const byId = new Map(JUDGE_RULE.map((r) => [r.id, r]));
    expect(byId.get("items")).toEqual({
      id: "items",
      kind: "different",
      fact: "The item numbers that are named differ (for example `3, 7` and `3, 8`), or one side names items and the other only says that there are some",
    });
    expect(byId.get("paper")).toEqual({
      id: "paper",
      kind: "different",
      fact: "Another paper, video, test or kind of work is meant (for example clinic paper and exam paper, or homework and work done in the lesson)",
    });
    expect(byId.get("whom")).toEqual({
      id: "whom",
      kind: "different",
      fact: "It is said to or about another person, or a request to the parent on one side is only a statement on the other",
    });
    expect(byId.get("score_wording")?.kind).toBe("same");
    expect(byId.get("score_wording")?.fact).toContain("80점");
    expect(byId.get("score_wording")?.fact).toContain("80/100");
    expect(byId.get("score_wording")?.fact).not.toContain("8/10");
    expect(byId.get("score")).toEqual({
      id: "score",
      kind: "different",
      fact: "Numeric score or its total differs (`8/10` and `80점` are different)",
    });
  });

  test("buildPairs plants items mutation when a line names item numbers", () => {
    const dayInputs = realisticFixture();
    const cmp = compareRecords({ days: dayInputs });
    const { key } = buildPairs(dayInputs, cmp, { seed: 42 });
    const itemPlants = Object.values(key.items).filter((it) => it.planted && it.mutation === "items");
    expect(itemPlants.length).toBeGreaterThanOrEqual(1);
    for (const p of itemPlants) {
      expect(p.line).toMatch(/오답 \d+/);
    }
  });
});

describe("F1g rule 2: planted lines look like real ones", () => {
  test("planted pairs carry all lines of that pupil's field on the other side, never collide with another line, and no structural property separates planted from real", () => {
    const dayInputs = realisticFixture();
    const cmp = compareRecords({ days: dayInputs });
    const { pairs, key } = buildPairs(dayInputs, cmp, { seed: 13 });

    const planted = pairs.filter((p) => key.items[p.id]!.planted);
    const real = pairs.filter((p) => !key.items[p.id]!.planted);
    expect(planted.length).toBeGreaterThanOrEqual(10);
    expect(real.length).toBeGreaterThanOrEqual(10);

    // Every planted pair must have ALL lines of that pupil's field on the other side, and never collide with any other line.
    const fieldLineCount = (group: string, field: JudgePairItem["field"], otherSide: "X" | "Y"): number => {
      const g = key.groups[group]!;
      const di = dayInputs.find((d) => d.day === g.day && d.pupil === g.pupil)!;
      const sideKind = otherSide === "X" ? g.xIs : g.xIs === "A" ? "S" : "A";
      const text =
        field === "progress" ? di[sideKind].progress
          : field === "homework" ? di[sideKind].homework
            : di[sideKind].lessonMemo;
      return text.split("\n").map((l) => l.trim()).filter(Boolean).length;
    };

    for (const p of planted) {
      const expectedLen = fieldLineCount(p.group, p.field, p.other_side);
      expect(p.other_lines.length).toBe(expectedLen);
      expect(p.other_lines.map((o) => o.text)).not.toContain(p.line);
    }

    // Check distribution equality / non-separation:
    // 1. Number of other_lines: planted must NOT all be length 1, and every planted length must appear among real pairs.
    const plantedLens = new Set(planted.map((p) => p.other_lines.length));
    const realLens = new Set(real.map((p) => p.other_lines.length));
    expect(plantedLens.size).toBeGreaterThan(1);
    for (const len of plantedLens) {
      expect(realLens.has(len)).toBe(true);
    }
    const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
    const plantedMeanLen = mean(planted.map((p) => p.other_lines.length));
    const realMeanLen = mean(real.map((p) => p.other_lines.length));
    expect(Math.abs(plantedMeanLen - realMeanLen)).toBeLessThan(1);

    // 2. Neutral id format & order: identical length/shape, interleaved indices.
    const idxOf = (id: string) => Number(id.slice(2));
    const plantedIdx = planted.map((p) => idxOf(p.id));
    const realIdx = real.map((p) => idxOf(p.id));
    expect(new Set(pairs.map((p) => p.id.length)).size).toBe(1);
    expect(new Set(pairs.flatMap((p) => p.other_lines.map((o) => o.id.length))).size).toBe(1);
    expect(Math.min(...plantedIdx)).toBeLessThan(Math.max(...realIdx));
    expect(Math.max(...plantedIdx)).toBeGreaterThan(Math.min(...realIdx));

    // 3. Field order and key lengths identical for every single pair.
    const pairFieldOrder = JSON.stringify(Object.keys(real[0]!));
    const otherFieldOrder = JSON.stringify(Object.keys(real[0]!.other_lines[0]!));
    for (const p of pairs) {
      expect(JSON.stringify(Object.keys(p))).toBe(pairFieldOrder);
      expect(p.group.length).toBe(real[0]!.group.length);
      expect(p.rule_digest.length).toBe(64);
      for (const o of p.other_lines) {
        expect(JSON.stringify(Object.keys(o))).toBe(otherFieldOrder);
      }
    }
  });

  test("never plants a mutated line that collides with another line on the other side", () => {
    const dayInputs: DayCompareInput[] = [
      {
        day: TODAY,
        pupil: PUPILS.vega.lms,
        A: {
          ...emptyRecord(),
          progress: [
            "- DailyTest 기본 80점",
            "- DailyTest 기본 90점",
            "- DailyTest 기본 95점",
          ].join("\n"),
        },
        S: {
          ...emptyRecord(),
          progress: [
            "- DailyTest 기본 80점",
            "- DailyTest 기본 90점",
          ].join("\n"),
        },
        T: emptyRecord(),
        decisions: [],
        results: [],
        askedDraft: true,
      },
    ];
    const cmp = compareRecords({ days: dayInputs });
    const { pairs, key } = buildPairs(dayInputs, cmp, { seed: 99 });
    for (const p of pairs) {
      if (!key.items[p.id]!.planted) continue;
      expect(p.other_lines.map((o) => o.text)).not.toContain(p.line);
    }
  });
});

describe("F1g rule 3: judge.ts score writes too_many.json (0600) and prints too_many_judged", () => {
  test("writes only plain too_many lines that at least one judge says S does not carry, with unscrubbed private report fields", async () => {
    await withTmp("too-many-judged", (dir) => {
      const dayInputs: DayCompareInput[] = [
        {
          day: TODAY,
          pupil: PUPILS.vega.lms,
          A: {
            ...emptyRecord(),
            progress: [
              `- ${PUPILS.vega.name} extra carried by both`,
              `- ${PUPILS.vega.name} extra rejected by j1`,
              `- ${PUPILS.vega.name} extra rejected by both`,
              "- Rigel swapped memo",
            ].join("\n"),
          },
          S: {
            ...emptyRecord(),
            progress: "- Shared baseline",
          },
          T: emptyRecord(),
          decisions: [],
          results: [],
          askedDraft: true,
        },
        {
          day: TODAY,
          pupil: PUPILS.rigel.lms,
          A: { ...emptyRecord(), progress: "- Rigel swapped memo" },
          S: { ...emptyRecord(), progress: "- Rigel swapped memo" },
          T: emptyRecord(),
          decisions: [],
          results: [],
          askedDraft: true,
        },
      ];
      const cmp = compareRecords({ days: dayInputs });
      expect(cmp.too_many.length).toBe(3);
      expect(cmp.wrong_pupil.length).toBe(1);

      const pupilTokens = [PUPILS.vega.name, PUPILS.vega.lms, PUPILS.vega.key, PUPILS.rigel.name, PUPILS.rigel.lms, PUPILS.rigel.key];
      const { pairs, key } = buildPairs(dayInputs, cmp, { seed: 5, pupilTokens });

      const reportPath = join(dir, "report.json");
      const keyPath = join(dir, "key.json");
      const j1Path = join(dir, "j1.jsonl");
      const j2Path = join(dir, "j2.jsonl");
      const outDir = join(dir, "scored");
      writeFileSync(reportPath, JSON.stringify({ too_many: cmp.too_many, wrong_pupil: cmp.wrong_pupil, comparison: cmp, dayInputs, pupilTokens }), { mode: 0o600 });
      writeFileSync(keyPath, JSON.stringify(key), { mode: 0o600 });

      const j1: JudgeAnswer[] = [];
      const j2: JudgeAnswer[] = [];
      for (const p of pairs) {
        const meta = key.items[p.id]!;
        if (meta.planted) {
          j1.push({ id: p.id, said: false, by: [], lacks: "planted" });
          j2.push({ id: p.id, said: false, by: [], lacks: "planted" });
        } else if (meta.line.includes("extra carried by both")) {
          j1.push({ id: p.id, said: true, by: [], lacks: "" });
          j2.push({ id: p.id, said: true, by: [], lacks: "" });
        } else if (meta.line.includes("extra rejected by j1")) {
          j1.push({ id: p.id, said: false, by: [], lacks: "absent" });
          j2.push({ id: p.id, said: true, by: [], lacks: "" });
        } else {
          j1.push({ id: p.id, said: false, by: [], lacks: "absent" });
          j2.push({ id: p.id, said: false, by: [], lacks: "absent" });
        }
      }
      writeFileSync(j1Path, `${j1.map((a) => JSON.stringify(a)).join("\n")}\n`, { mode: 0o600 });
      writeFileSync(j2Path, `${j2.map((a) => JSON.stringify(a)).join("\n")}\n`, { mode: 0o600 });

      const proc = Bun.spawnSync(
        ["bun", JUDGE_PATH, "score", `--key=${keyPath}`, `--j1=${j1Path}`, `--j2=${j2Path}`, `--report=${reportPath}`, `--out=${outDir}`],
        { stdout: "pipe", stderr: "pipe" },
      );
      const stdout = proc.stdout.toString();
      const lines = parseJsonLines(stdout);
      expect(lines.find((l) => l.name === "too_many_judged")).toEqual({
        name: "too_many_judged",
        value: 2,
        limit: null,
        ok: null,
        engine: "ont",
      });
      // Stdout must not leak private pupil tokens.
      expect(stdout).not.toContain(PUPILS.vega.name);
      expect(stdout).not.toContain(PUPILS.vega.lms);
      expect(stdout).not.toContain("extra rejected");

      const tooManyPath = join(outDir, "too_many.json");
      expect(existsSync(tooManyPath)).toBe(true);
      expect(statSync(tooManyPath).mode & 0o777).toBe(0o600);
      const saved = JSON.parse(readFileSync(tooManyPath, "utf8")) as { day: string; pupil: string; field: string; line: string }[];
      expect(saved).toEqual([
        { day: TODAY, pupil: PUPILS.vega.lms, field: "progress", line: `- ${PUPILS.vega.name} extra rejected by j1` },
        { day: TODAY, pupil: PUPILS.vega.lms, field: "progress", line: `- ${PUPILS.vega.name} extra rejected by both` },
      ]);
      // Original report too_many remains untouched.
      const reportAfter = JSON.parse(readFileSync(reportPath, "utf8")) as { too_many: unknown[] };
      expect(reportAfter.too_many.length).toBe(3);

      // When a judge is unfit, too_many.json is not written and too_many_judged is not printed.
      const badJ1 = j1.map((a, i) => (key.items[a.id]!.planted && i >= 0 ? { ...a, said: true } : a));
      const badJ1Path = join(dir, "bad-j1.jsonl");
      const unfitOut = join(dir, "unfit");
      writeFileSync(badJ1Path, `${badJ1.map((a) => JSON.stringify(a)).join("\n")}\n`, { mode: 0o600 });
      const unfitProc = Bun.spawnSync(
        ["bun", JUDGE_PATH, "score", `--key=${keyPath}`, `--j1=${badJ1Path}`, `--j2=${j2Path}`, `--report=${reportPath}`, `--out=${unfitOut}`],
        { stdout: "pipe", stderr: "pipe" },
      );
      expect(unfitProc.exitCode).toBe(1);
      expect(existsSync(join(unfitOut, "too_many.json"))).toBe(false);
      expect(unfitProc.stdout.toString()).not.toContain("too_many_judged");
    });
  }, 60_000);
});

describe("F1g rule 4: main.ts --part=2 door", () => {
  test("refuses --part=2 --effects=off, --part=1 --effects=on, and --from/--days/--pupils beside --part=2", async () => {
    await withTmp("part2-guards", (dir) => {
      const p2Off = Bun.spawnSync(["bun", "--no-env-file", MAIN_PATH, "--part=2", `--out=${dir}`, "--effects=off"], { stdout: "pipe", stderr: "pipe" });
      expect(p2Off.exitCode).toBe(2);
      expect(parseJsonLines(p2Off.stdout.toString())[0]).toMatchObject({ name: "part", ok: false });

      const p1On = Bun.spawnSync(["bun", "--no-env-file", MAIN_PATH, "--part=1", `--out=${dir}`, "--effects=on"], { stdout: "pipe", stderr: "pipe" });
      expect(p1On.exitCode).toBe(2);
      expect(parseJsonLines(p1On.stdout.toString())[0]).toMatchObject({ name: "effects", ok: false });

      for (const flag of [`--from=${dir}`, `--days=${dir}`, `--pupils=${join(dir, "p.json")}`, `--edu-ops=/bin/false`]) {
        const proc = Bun.spawnSync(["bun", "--no-env-file", MAIN_PATH, "--part=2", `--out=${dir}`, "--effects=on", flag], { stdout: "pipe", stderr: "pipe" });
        expect(proc.exitCode).toBe(2);
        expect(parseJsonLines(proc.stdout.toString())[0]).toMatchObject({ name: "part", value: "part_2_is_invented", ok: false });
      }
    });
  }, 60_000);

  test("main.ts --part=2 --out=<dir> --effects=on calls runEffects({ out }) and returns its exit code", async () => {
    await withTmp("part2-call", async (dir) => {
      const calls: { out: string }[] = [];
      const code0 = await mainCli(
        ["--part=2", `--out=${dir}`, "--effects=on"],
        { runEffects: async (o) => { calls.push(o); return 0; } },
      );
      expect(code0).toBe(0);
      expect(calls).toEqual([{ out: dir }]);

      const code1 = await mainCli(
        ["--part=2", `--out=${dir}`, "--effects=on"],
        { runEffects: async (o) => { calls.push(o); return 1; } },
      );
      expect(code1).toBe(1);
      expect(calls.length).toBe(2);
    });
  });
});

void chmodSync;
void judgeRuleDigest;
