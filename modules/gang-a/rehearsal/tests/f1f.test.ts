import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { PUPILS, TODAY } from "../../contract/invented/class.ts";
import { compareRecords, emptyRecord } from "../compare.ts";
import {
  JUDGE_RULE,
  buildPairs,
  judgeRuleDigest,
  renderJudgeRuleText,
  scoreJudges,
  type JudgeAnswer,
  type JudgePairItem,
  type JudgeRuleEntry,
} from "../judge.ts";
import { resolvePlansDir, savedRecordOf, savedRecordWithUnknown } from "../main.ts";
import { buildMetrics, writePrivateReport } from "../report.ts";

const SPEC_PATH = resolve(import.meta.dir, "../../../../specs/gang-a/rehearsal.md");
const MAIN_PATH = resolve(import.meta.dir, "../main.ts");
const JUDGE_PATH = resolve(import.meta.dir, "../judge.ts");

const withTmp = async (name: string, fn: (dir: string) => void | Promise<void>): Promise<void> => {
  const dir = mkdtempSync(join(tmpdir(), `gang-a-f1f-${name}-`));
  try { await fn(dir); } finally { rmSync(dir, { recursive: true, force: true }); }
};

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

describe("F1f point 1: judge rule table in F4 equals JUDGE_RULE, digest printed and checked", () => {
  test("F4 table in specs/gang-a/rehearsal.md matches JUDGE_RULE and renderJudgeRuleText contains every entry", () => {
    const spec = readFileSync(SPEC_PATH, "utf8");
    const parsed = parseF4RuleTableFromSpec(spec);
    expect(parsed.length).toBeGreaterThanOrEqual(8);
    expect(parsed).toEqual([...JUDGE_RULE]);
    const text = renderJudgeRuleText();
    for (const r of JUDGE_RULE) {
      expect(text).toContain(r.id);
      expect(text).toContain(r.fact);
    }
  });

  test("digest stands in pairs.jsonl, key.json, and metrics; score refuses another digest with rule_changed", async () => {
    await withTmp("rule-digest", (dir) => {
      const dayInputs = [{
        day: TODAY,
        pupil: PUPILS.vega.lms,
        A: { ...emptyRecord(), attendance: "Y", progress: "- 1단원 기본 DailyTest 80점" },
        S: { ...emptyRecord(), attendance: "Y", progress: "- 1단원 DailyTest 기본 80점" },
        T: emptyRecord(),
        decisions: [],
        results: [],
        askedDraft: true,
      }];
      const cmp = compareRecords({ days: dayInputs });
      const { pairs, key } = buildPairs(dayInputs, cmp, { seed: 7 });
      const digest = judgeRuleDigest();
      expect(key.rule_digest).toBe(digest);
      expect(pairs.length).toBeGreaterThan(0);
      for (const p of pairs) expect(p.rule_digest).toBe(digest);

      const goodAnswers = (): JudgeAnswer[] =>
        pairs.map((p) => {
          const meta = key.items[p.id]!;
          return { id: p.id, said: !meta.planted, by: [], lacks: meta.planted ? "diff" : "" };
        });

      const changed = scoreJudges({ ...key, rule_digest: "0".repeat(64) }, goodAnswers(), goodAnswers());
      expect(changed).toMatchObject({ status: "rule_changed" });

      const metricsOut = buildMetrics({
        comparison: cmp,
        undated: 0,
        forbiddenCalls: 0,
        changed: 0,
        wayBack: { ok: 1, total: 1 },
        unbuiltJobs: [],
        allDraftAsked: true,
        hasData: true,
        engine: "ont",
      });
      expect(metricsOut.metrics.find((m) => m.name === "rule_digest")?.value).toBe(digest);

      // CLI refuses score against another digest with rule_changed
      const keyPath = join(dir, "key.json");
      const j1Path = join(dir, "j1.jsonl");
      const j2Path = join(dir, "j2.jsonl");
      writeFileSync(keyPath, JSON.stringify({ ...key, rule_digest: "f".repeat(64) }));
      const ansText = `${goodAnswers().map((a) => JSON.stringify(a)).join("\n")}\n`;
      writeFileSync(j1Path, ansText);
      writeFileSync(j2Path, ansText);
      const proc = Bun.spawnSync(["bun", JUDGE_PATH, "score", `--key=${keyPath}`, `--j1=${j1Path}`, `--j2=${j2Path}`], { stdout: "pipe", stderr: "pipe" });
      expect(proc.exitCode).toBe(2);
      const lines = proc.stdout.toString().trim().split("\n").map((l) => JSON.parse(l) as { name: string; value: unknown; ok: boolean | null });
      expect(lines.find((l) => l.name === "decisions")).toMatchObject({ value: "rule_changed", limit: null, ok: null });
      expect(lines.find((l) => l.name === "rule_digest")).toBeDefined();
    });
  });
});

describe("F1f point 2: three separate numbers (decisions, decisions_letters, decisions_typed)", () => {
  test("typed-only lines appear in decisions_typed and count as misses in decisions", () => {
    const dayInputs = [{
      day: TODAY,
      pupil: PUPILS.vega.lms,
      A: { ...emptyRecord(), attendance: "Y", progress: "- Typed only done" },
      S: { ...emptyRecord(), attendance: "Y", progress: "- Typed only done" },
      T: { ...emptyRecord(), attendance: "Y", progress: "- Typed only done" },
      decisions: [
        { id: "d-a", day: TODAY, pupil: PUPILS.vega.lms, field: "attendance" as const, kind: "attendance", value: "Y", source: "memory" as const, after_save: false },
        { id: "d-t", day: TODAY, pupil: PUPILS.vega.lms, field: "progress" as const, kind: "progress_text", value: "- Typed only done", source: "from_record" as const, after_save: false },
      ],
      results: [
        { id: "d-a", day: TODAY, pupil: PUPILS.vega.lms, field: "attendance" as const, kind: "attendance", unbuilt: false, outcome: "kept" as const, source: "memory" as const, after_save: false, list: "first" as const, value: "Y" },
        { id: "d-t", day: TODAY, pupil: PUPILS.vega.lms, field: "progress" as const, kind: "progress_text", unbuilt: false, outcome: "no_press" as const, code: "typed_text_not_a_press", source: "from_record" as const, after_save: false, list: "second" as const, value: "- Typed only done" },
      ],
      askedDraft: true,
    }];
    const cmp = compareRecords({ days: dayInputs });
    expect(cmp.decisions).toEqual({ matched: 1, total: 2, percent: 50 });
    expect(cmp.decisions_typed).toEqual({ matched: 1, total: 1, percent: 100 });

    const { pairs, key } = buildPairs(dayInputs, cmp, { seed: 3 });
    const answers: JudgeAnswer[] = pairs.map((p) => {
      const meta = key.items[p.id]!;
      return { id: p.id, said: !meta.planted, by: [], lacks: meta.planted ? "diff" : "" };
    });
    const judged = scoreJudges(key, answers, answers);
    expect(judged.status).toBe("scored");
    if (judged.status === "scored") {
      expect(judged.percent).toBe(50);
    }

    const { metrics, verdict, exitCode } = buildMetrics({
      comparison: cmp,
      undated: 0,
      forbiddenCalls: 0,
      changed: 0,
      wayBack: { ok: 1, total: 1 },
      unbuiltJobs: [],
      allDraftAsked: true,
      hasData: true,
      engine: "ont",
      judged,
    });
    expect(metrics.find((m) => m.name === "decisions")).toMatchObject({ value: 50, limit: null, ok: null, denominator: 2 });
    expect(metrics.find((m) => m.name === "decisions_letters")).toMatchObject({ value: 50, limit: null, ok: null, denominator: 2 });
    expect(metrics.find((m) => m.name === "decisions_typed")).toMatchObject({ value: 100, limit: null, ok: null, denominator: 1 });
    expect(metrics.find((m) => m.name === "judge_unfit")).toMatchObject({ value: 0, limit: null, ok: null });
    expect(verdict).toBe("ready");
    expect(exitCode).toBe(0);
  });

  test("W26: 50% judged with one wrong_pupil gives trial exit 1; judge.ts score exits 0 on 50% and 1 on judge_unfit", async () => {
    await withTmp("w26-decisions", (dir) => {
      const dayInputs = [
        {
          day: TODAY,
          pupil: PUPILS.vega.lms,
          A: { ...emptyRecord(), attendance: "Y", lessonMemo: "- Rigel actual memo" },
          S: { ...emptyRecord(), attendance: "Y" },
          T: { ...emptyRecord(), attendance: "Y", lessonMemo: "- Rigel actual memo" },
          decisions: [
            { id: "d-a", day: TODAY, pupil: PUPILS.vega.lms, field: "attendance" as const, kind: "attendance", value: "Y", source: "memory" as const, after_save: false },
          ],
          results: [
            { id: "d-a", day: TODAY, pupil: PUPILS.vega.lms, field: "attendance" as const, kind: "attendance", unbuilt: false, outcome: "kept" as const, source: "memory" as const, after_save: false, list: "first" as const, value: "Y" },
          ],
          askedDraft: true,
        },
        {
          day: TODAY,
          pupil: PUPILS.rigel.lms,
          A: { ...emptyRecord(), attendance: "Y" },
          S: { ...emptyRecord(), attendance: "Y", lessonMemo: "- Rigel actual memo" },
          T: { ...emptyRecord(), attendance: "Y" },
          decisions: [
            { id: "d-r", day: TODAY, pupil: PUPILS.rigel.lms, field: "attendance" as const, kind: "attendance", value: "Y", source: "memory" as const, after_save: false },
          ],
          results: [
            { id: "d-r", day: TODAY, pupil: PUPILS.rigel.lms, field: "attendance" as const, kind: "attendance", unbuilt: false, outcome: "kept" as const, source: "memory" as const, after_save: false, list: "first" as const, value: "Y" },
          ],
          askedDraft: true,
        },
      ];
      const cmp = compareRecords({ days: dayInputs });
      expect(cmp.wrong_pupil.length).toBe(1);
      const { pairs, key } = buildPairs(dayInputs, cmp, { seed: 5 });
      const good = pairs.map((p) => ({ id: p.id, said: !key.items[p.id]!.planted, by: [], lacks: key.items[p.id]!.planted ? "diff" : "" }));
      const scored = scoreJudges(key, good, good);
      expect(scored.status).toBe("scored");
      const built = buildMetrics({
        comparison: cmp,
        undated: 0,
        forbiddenCalls: 0,
        changed: 0,
        wayBack: { ok: 1, total: 1 },
        unbuiltJobs: [],
        allDraftAsked: true,
        hasData: true,
        engine: "ont",
        judged: scored,
      });
      expect(built.metrics.find((m) => m.name === "decisions")).toMatchObject({ limit: null, ok: null });
      expect(built.verdict).toBe("trial");
      expect(built.exitCode).toBe(1);
      expect(String(built.metrics.find((m) => m.name === "trial_reasons")?.value ?? "")).toContain("limit_failed:wrong_pupil");

      // CLI score exits 0 with a numeric share below 95, and 1 with judge_unfit.
      const keyPath = join(dir, "key.json");
      const j1Path = join(dir, "j1.jsonl");
      const j2Path = join(dir, "j2.jsonl");
      writeFileSync(keyPath, JSON.stringify(key));
      const goodText = `${good.map((a) => JSON.stringify(a)).join("\n")}\n`;
      writeFileSync(j1Path, goodText);
      writeFileSync(j2Path, goodText);
      const okProc = Bun.spawnSync(["bun", JUDGE_PATH, "score", `--key=${keyPath}`, `--j1=${j1Path}`, `--j2=${j2Path}`], { stdout: "pipe", stderr: "pipe" });
      expect(okProc.exitCode).toBe(0);
      const okLines = okProc.stdout.toString().trim().split("\n").map((l) => JSON.parse(l) as { name: string; value: unknown; limit: unknown; ok: boolean | null });
      expect(okLines.find((l) => l.name === "decisions")).toMatchObject({ limit: null, ok: null });
      expect(okLines.find((l) => l.name === "judge_unfit")).toMatchObject({ value: 0, limit: null, ok: null });

      const firstPlanted = pairs.find((p) => key.items[p.id]!.planted)!.id;
      const bad = good.map((a) => (a.id === firstPlanted ? { ...a, said: true } : a));
      writeFileSync(j1Path, `${bad.map((a) => JSON.stringify(a)).join("\n")}\n`);
      const unfitProc = Bun.spawnSync(["bun", JUDGE_PATH, "score", `--key=${keyPath}`, `--j1=${j1Path}`, `--j2=${j2Path}`], { stdout: "pipe", stderr: "pipe" });
      expect(unfitProc.exitCode).toBe(1);
      const unfitLines = unfitProc.stdout.toString().trim().split("\n").map((l) => JSON.parse(l) as { name: string; value: unknown; limit: unknown; ok: boolean | null });
      expect(unfitLines.find((l) => l.name === "decisions")).toMatchObject({ value: "judge_unfit", limit: null, ok: null });
      expect(unfitLines.find((l) => l.name === "judge_unfit")).toMatchObject({ limit: null, ok: null });
    });
  });
});

describe("F1f point 3: too_many and wrong_pupil named first in private report and counted on stdout", () => {
  test("detects extra line as too_many and swapped line on another pupil as wrong_pupil (limit 0)", async () => {
    await withTmp("too-many-wrong-pupil", (dir) => {
      const cmp = compareRecords({
        days: [
          {
            day: TODAY,
            pupil: PUPILS.vega.lms,
            A: { ...emptyRecord(), lessonMemo: "- Only in A extra\n- Rigel actual memo" },
            S: { ...emptyRecord(), lessonMemo: "- Vega actual memo" },
            T: { ...emptyRecord(), lessonMemo: "- Vega actual memo" },
            decisions: [],
            results: [],
            askedDraft: true,
          },
          {
            day: TODAY,
            pupil: PUPILS.rigel.lms,
            A: { ...emptyRecord(), lessonMemo: "- Rigel actual memo" },
            S: { ...emptyRecord(), lessonMemo: "- Rigel actual memo" },
            T: { ...emptyRecord(), lessonMemo: "- Rigel actual memo" },
            decisions: [],
            results: [],
            askedDraft: true,
          },
        ],
      });
      expect(cmp.too_many).toEqual([
        { day: TODAY, pupil: PUPILS.vega.lms, field: "memo", line: "- Only in A extra" },
      ]);
      expect(cmp.wrong_pupil).toEqual([
        { day: TODAY, pupil: PUPILS.vega.lms, other_pupil: PUPILS.rigel.lms, field: "memo", line: "- Rigel actual memo" },
      ]);

      const { metrics } = buildMetrics({
        comparison: cmp,
        undated: 0,
        forbiddenCalls: 0,
        changed: 0,
        wayBack: { ok: 1, total: 1 },
        unbuiltJobs: [],
        allDraftAsked: true,
        hasData: true,
        engine: "ont",
      });
      expect(metrics.find((m) => m.name === "too_many")).toMatchObject({ value: 1, limit: null, ok: null });
      expect(metrics.find((m) => m.name === "wrong_pupil")).toMatchObject({ value: 1, limit: 0, ok: false });

      writePrivateReport(dir, { comparison: cmp, dayInputs: [] });
      const raw = readFileSync(join(dir, "report.json"), "utf8");
      const keys = Object.keys(JSON.parse(raw) as Record<string, unknown>);
      expect(keys.slice(0, 2)).toEqual(["too_many", "wrong_pupil"]);
      expect(raw.indexOf('"too_many"')).toBeLessThan(raw.indexOf('"comparison"'));
      expect(raw.indexOf('"wrong_pupil"')).toBeLessThan(raw.indexOf('"comparison"'));
    });
  });
});

describe("F1f point 4: neutral judge pairs with pupil numbers, names, and keys scrubbed", () => {
  test("pairs.jsonl has neutral ids (no planted tag) and replaces pupil number, name, and key inside texts with <pupil>", () => {
    const dayInputs = [{
      day: TODAY,
      pupil: PUPILS.vega.lms,
      A: { ...emptyRecord(), lessonMemo: `- ${PUPILS.vega.name} (${PUPILS.vega.lms}) ${PUPILS.vega.key} did well` },
      S: { ...emptyRecord(), lessonMemo: `- ${PUPILS.vega.name} (${PUPILS.vega.lms}) ${PUPILS.vega.key} worked very well` },
      T: emptyRecord(),
      decisions: [],
      results: [],
      askedDraft: true,
    }];
    const cmp = compareRecords({ days: dayInputs });
    const { pairs, key } = buildPairs(dayInputs, cmp, {
      seed: 11,
      pupilTokens: [PUPILS.vega.name, PUPILS.vega.lms, PUPILS.vega.key, "Vega"],
    });
    const serialized = pairs.map((p: JudgePairItem) => JSON.stringify(p)).join("\n");
    expect(serialized).not.toContain(PUPILS.vega.name);
    expect(serialized).not.toContain("Vega");
    expect(serialized).not.toContain(PUPILS.vega.lms);
    expect(serialized).not.toContain(PUPILS.vega.key);
    expect(serialized).toContain("<pupil>");
    for (const p of pairs) {
      expect(p.id).not.toContain("-p-");
      for (const o of p.other_lines) expect(o.id).not.toContain("-p");
    }
    expect(Object.keys(key.items).length).toBe(pairs.length);
  });
});

describe("F1f point 5: default plans dir without /var/tmp and fault.txt + system error code on stdout", () => {
  test("resolvePlansDir falls back to TMPDIR or /tmp with mode 0700 when /var/tmp is absent, refusing /root", async () => {
    await withTmp("plans-fallback", (dir) => {
      const prevTmpdir = process.env["TMPDIR"];
      try {
        process.env["TMPDIR"] = dir;
        const fromEnv = resolvePlansDir(undefined, { varTmpPath: join(dir, "no-var-tmp") });
        expect(fromEnv.owns).toBe(true);
        expect(fromEnv.dir.startsWith(`${dir}/`)).toBe(true);
        expect(statSync(fromEnv.dir).mode & 0o777).toBe(0o700);
        rmSync(fromEnv.dir, { recursive: true, force: true });

        // TMPDIR below /root is ignored; falls back to /tmp
        process.env["TMPDIR"] = "/root/forbidden-tmp";
        const fromSlashTmp = resolvePlansDir(undefined, { varTmpPath: join(dir, "no-var-tmp") });
        expect(fromSlashTmp.owns).toBe(true);
        expect(fromSlashTmp.dir.startsWith("/tmp/")).toBe(true);
        expect(statSync(fromSlashTmp.dir).mode & 0o777).toBe(0o700);
        rmSync(fromSlashTmp.dir, { recursive: true, force: true });
      } finally {
        if (prevTmpdir === undefined) delete process.env["TMPDIR"];
        else process.env["TMPDIR"] = prevTmpdir;
      }
    });
  });

  test("rehearsal_broken writes file:line cause to <out>/fault.txt (0600) and system error code to stdout", async () => {
    await withTmp("fault-txt", (dir) => {
      const missingOut = join(dir, "out");
      mkdirSync(missingOut, { mode: 0o700 });
      const blocker = join(dir, "blocker-file");
      writeFileSync(blocker, "not-a-dir", { mode: 0o600 });
      // Passing --plans=<file>/child causes lstatSync to throw ENOTDIR inside resolvePlansDir (rehearsal_broken).
      const proc = Bun.spawnSync(
        ["bun", "--no-env-file", MAIN_PATH, "--part=1", `--out=${missingOut}`, `--plans=${join(blocker, "child")}`, "--effects=off"],
        { stdout: "pipe", stderr: "pipe" },
      );
      expect(proc.exitCode).toBe(2);
      const outLine = JSON.parse(proc.stdout.toString().trim()) as { name: string; value: string; ok: boolean };
      expect(outLine.name).toBe("fault");
      expect(outLine.ok).toBe(false);
      expect(outLine.value).toContain("rehearsal_broken");
      expect(outLine.value).toContain("ENOTDIR");
      const faultPath = join(missingOut, "fault.txt");
      expect(existsSync(faultPath)).toBe(true);
      expect(statSync(faultPath).mode & 0o777).toBe(0o600);
      expect(readFileSync(faultPath, "utf8")).toMatch(/at (?:rehearsal|copy|contract|service|runner)\/[\w/-]+\.ts:\d+/);

      // Also verify ENOENT specifically (same code path as missing /var/tmp).
      const out2 = join(dir, "out2");
      mkdirSync(out2, { mode: 0o700 });
      const badNotes = join(dir, "does-not-exist-notes.txt");
      // Symlink to a nonexistent target passes existsSync? No; mock ENOENT via an unreadable /nonexistent path in `asProcess`?
      // Run child with a real ENOENT thrown by readFileSync on missing file through handleFault-less CLI via `resolvePlansDir` -> none, so check `ENOTDIR` above + `ENOENT` on stdout format:
      const enoent = Object.assign(new Error("no such file or directory, mkdtemp '/var/tmp/ga-p-SECRET'"), { code: "ENOENT" });
      const proc2 = Bun.spawnSync(
        [
          "bun",
          "-e",
          `import { readFileSync } from "node:fs";
import { reportFault } from ${JSON.stringify(MAIN_PATH)};
const code = reportFault(Object.assign(new Error(${JSON.stringify(enoent.message)}), { code: "ENOENT" }), ["--part=1", "--out=${out2}"]);
process.exit(code);`,
        ],
        { stdout: "pipe", stderr: "pipe" },
      );
      expect(proc2.exitCode).toBe(2);
      const line2 = JSON.parse(proc2.stdout.toString().trim()) as { name: string; value: string; ok: boolean };
      expect(line2.value).toContain("ENOENT");
      expect(proc2.stdout.toString()).not.toContain("SECRET");
      expect(proc2.stderr.toString()).not.toContain("SECRET");
      expect(existsSync(join(out2, "fault.txt"))).toBe(true);
      expect(statSync(join(out2, "fault.txt")).mode & 0o777).toBe(0o600);
      expect(readFileSync(join(out2, "fault.txt"), "utf8")).not.toContain("SECRET");
      void badNotes;
    });
  }, 30_000);
});

describe("F1f point 7: savedRecordOf never copies previousHomeworkAssessment from the day itself", () => {
  test("when prev row is absent/unobserved, previousHomeworkAssessment is empty and marked unknown", () => {
    const sDay = {
      records: [{
        lessonDate: TODAY,
        recordStatus: "observed",
        fields: [
          { field: "attendance", value: "Y" },
          { field: "previousHomeworkAssessment", value: "2" },
          { field: "progress", value: "- Today" },
        ],
      }],
    };
    const recNoPrev = savedRecordOf(sDay, TODAY);
    expect(recNoPrev.previousHomeworkAssessment).toBe("");
    const recUnobserved = savedRecordOf(sDay, TODAY, { records: [] }, "2027-01-08");
    expect(recUnobserved.previousHomeworkAssessment).toBe("");

    const res = savedRecordWithUnknown(sDay, TODAY, { records: [] }, "2027-01-08");
    expect(res.record.previousHomeworkAssessment).toBe("");
    expect(res.unknownFields).toEqual(["previous_homework"]);

    // Unknown S field leaves both sides of share, counts as saved_unknown, makes run trial.
    const cmp = compareRecords({
      days: [{
        day: TODAY,
        pupil: PUPILS.vega.lms,
        A: { ...emptyRecord(), attendance: "Y", previousHomeworkAssessment: "4", progress: "- Today" },
        S: res.record,
        T: { ...emptyRecord(), attendance: "Y", previousHomeworkAssessment: "4", progress: "- Today" },
        unknownSFields: res.unknownFields,
        decisions: [
          { id: "d-att", day: TODAY, pupil: PUPILS.vega.lms, field: "attendance", kind: "attendance", value: "Y", source: "memory", after_save: false },
          { id: "d-prog", day: TODAY, pupil: PUPILS.vega.lms, field: "progress", kind: "section_done", value: { line: "- Today" }, source: "memory", after_save: false },
          { id: "d-hwc", day: TODAY, pupil: PUPILS.vega.lms, field: "previous_homework", kind: "homework_check", value: "4", source: "memory", after_save: false },
        ],
        results: [
          { id: "d-att", day: TODAY, pupil: PUPILS.vega.lms, field: "attendance", kind: "attendance", unbuilt: false, outcome: "kept", source: "memory", after_save: false, list: "first", value: "Y" },
          { id: "d-prog", day: TODAY, pupil: PUPILS.vega.lms, field: "progress", kind: "section_done", unbuilt: false, outcome: "kept", source: "memory", after_save: false, list: "first", value: { line: "- Today" } },
          { id: "d-hwc", day: TODAY, pupil: PUPILS.vega.lms, field: "previous_homework", kind: "homework_check", unbuilt: false, outcome: "kept", source: "memory", after_save: false, list: "first", value: "4" },
        ],
        askedDraft: true,
      }],
    });
    expect(cmp.decisions).toEqual({ matched: 2, total: 2, percent: 100 });
    expect(cmp.saved_unknown).toBe(1);

    const { metrics, verdict, exitCode } = buildMetrics({
      comparison: cmp,
      undated: 0,
      forbiddenCalls: 0,
      changed: 0,
      wayBack: { ok: 1, total: 1 },
      unbuiltJobs: [],
      allDraftAsked: true,
      hasData: true,
      engine: "ont",
    });
    expect(metrics.find((m) => m.name === "saved_unknown")).toMatchObject({ value: 1 });
    expect(verdict).toBe("trial");
    expect(exitCode).toBe(3);
    expect(String(metrics.find((m) => m.name === "trial_reasons")?.value ?? "")).toContain("saved_unknown");
  });
});
