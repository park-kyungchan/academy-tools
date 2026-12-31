import { dirname, join } from 'node:path';
import { readFileSync, writeFileSync } from 'node:fs';
import {
  executeWithOwnerSession,
  runInRequestMode,
  type AcademyCredential,
  type AcademyPrincipal,
  type SourceTransport,
} from '../../../../../apps/academy/dc-gang-a/src/lms/academyHttpClient.ts';
import type { ExpectedPagePins } from '../../../../../apps/academy/dc-gang-a/src/lms/expectedPagePins.ts';
import type { ExpectedExamWireHashes } from '../../../../../apps/academy/dc-gang-a/src/lms/examPaperWrite.ts';
import { GatedWriteRefusal, SEND_LEDGER_TOOLS, canonicalJson, sha256Hex } from '../../../../../apps/academy/dc-gang-a/src/lms/gatedWriteLedger.ts';
import {
  MAX_REUSABLE_POOL_ROWS,
  ReusableTestPoolCreateFailure,
  reusableTestPoolRequest,
  type ReusablePoolDispatch,
  type ReusableTestPoolInput,
} from '../../../../../apps/academy/dc-gang-a/src/lms/reusableTestPoolProtocol.ts';
import {
  assignMonthlyExamPaper,
  computeMonthlyExamSavePlanSha256,
  createMonthlyExamBlueprint,
  curateBlueprint,
  planMonthlyExamAssign,
  planMonthlyExamSave,
  saveMonthlyExamPaper,
  type AssignMonthlyExamPaperResult,
  type CandidateExamItem,
  type CurationOp,
  type MonthlyExamAssignPlan,
  type MonthlyExamAssignTargetInput,
  type MonthlyExamAssignTransport,
  type MonthlyExamBlueprint,
  type MonthlyExamSavePlan,
  type MonthlyExamSaveTransport,
  type SaveMonthlyExamPaperResult,
  type WrongHistoryEntry,
} from '../../../../../apps/academy/dc-gang-a/src/lms/monthlyExamCuration.ts';
import { beginSend, hearingTransport, reconcileSends, sameSendTarget, type ReconciledAttempt, type SendAttempt, type SendAttemptView } from './attempt-ledger.ts';
import { examTargetOf, madeByAnotherPlan, observeExam, onConfirmedExam, recordAssign, recordPaperSave, type ExamPlanLike } from './exam-attempt.ts';
import { withReadOnlyLmsClient, type ReaderRuntime } from './readers.ts';
import {
  EXIT_REFUSED,
  EXIT_UNAVAILABLE,
  EduOpsError,
  redactSensitive,
  refuse,
  seoulDateString,
  type CauseClass,
} from './types.ts';

export interface ExamCommandRuntime {
  principal: AcademyPrincipal;
  credential: () => AcademyCredential;
  transport?: SourceTransport;
  examSaveTransport?: MonthlyExamSaveTransport;
  examAssignTransport?: MonthlyExamAssignTransport;
  poolSaveRunner?: (
    input: ReusableTestPoolInput,
    beforeDispatch: (admission: ReusablePoolDispatch) => Promise<void>,
    onCreated?: (poolNo: string) => void,
  ) => Promise<Record<string, unknown>>;
  /** The attempt ledger (default DEFAULT_ATTEMPT_LEDGER_PATH). */
  attemptLedgerPath?: string | null;
  expectedWireHashes?: ExpectedExamWireHashes;
  /** Tests only. */
  expectedPagePins?: ExpectedPagePins;
  now?: () => number;
}

const INVALID_INPUT_CODES = new Set([
  'invalid_test_gubun',
  'tool_input_invalid',
  'duplicate_item',
  'item_not_found',
  'too_many_items',
  'invalid_item_order',
  'invalid_points_total',
]);

const PERMISSION_BLOCK_CODES = new Set([
  'public_scope_forbidden',
  'class_target_deferred',
  'user_approval_required',
  'approval_plan_mismatch',
  'approval_expired',
  'assign_duplicate',
  'reconcile_blocks_retry',
]);

const PARSER_DRIFT_CODES = new Set([
  'wire_hash_mismatch',
  'assign_validate_unreadable',
  'exam_response_unverified',
]);

export function mapExamRefusal(error: unknown, checked: readonly string[]): never {
  if (error instanceof EduOpsError) throw error;
  if (error instanceof GatedWriteRefusal) {
    let causeClass: CauseClass = 'system_error';
    let exitCode: typeof EXIT_REFUSED | typeof EXIT_UNAVAILABLE = EXIT_UNAVAILABLE;
    if (INVALID_INPUT_CODES.has(error.code)) {
      causeClass = 'invalid_input';
      exitCode = EXIT_REFUSED;
    } else if (PERMISSION_BLOCK_CODES.has(error.code)) {
      causeClass = 'permission_block';
      exitCode = EXIT_REFUSED;
    } else if (PARSER_DRIFT_CODES.has(error.code)) {
      causeClass = 'parser_drift';
      exitCode = EXIT_UNAVAILABLE;
    }
    const nextAction =
      error.code === 'invalid_test_gubun'
        ? 'Use a pinned fa testgubun ID (1161 월말평가, 1260 월말평가(선행), 1180, 1261, 1162, 1163, 1550, 1190, 2030).'
        : error.code === 'user_approval_required'
          ? 'Run with --dry-run first to inspect planSha256, then pass --approve <planSha256> after teacher approval.'
          : error.code === 'approval_plan_mismatch'
            ? 'Re-run --dry-run and pass the exact matching --approve <planSha256>.'
            : error.code === 'approval_expired'
              ? 'Approval expired (>15m); generate a new --dry-run plan and obtain fresh approval.'
              : error.code === 'class_target_deferred'
                ? 'Only individual student targets (iden=1) are allowed; class targets are refused.'
                : error.code === 'public_scope_forbidden'
                  ? 'Private teacher scope (private_chk=1) and named student targets are strictly required.'
                  : `Monthly exam protocol refused with ${error.code}; inspect blueprint or target state.`;
    throw new EduOpsError(exitCode, causeClass, error.code, checked, nextAction);
  }
  throw error;
}

function readJsonFile(filePath: string, checked: readonly string[]): unknown {
  let raw: string;
  try {
    raw = readFileSync(filePath, 'utf8');
  } catch {
    refuse('invalid_input', 'input_file_unreadable', checked, `Could not read JSON file: ${filePath}`);
  }
  try {
    return JSON.parse(raw);
  } catch {
    refuse('invalid_input', 'input_json_invalid', checked, `Invalid JSON in file: ${filePath}`);
  }
}

function readBlueprintFile(filePath: string, checked: readonly string[]): MonthlyExamBlueprint {
  const parsed = readJsonFile(filePath, checked);
  if (
    !parsed ||
    typeof parsed !== 'object' ||
    Array.isArray(parsed) ||
    (parsed as Record<string, unknown>).version !== 'monthly_exam_blueprint_v4'
  ) {
    refuse('invalid_input', 'blueprint_invalid', checked, `File is not a valid monthly_exam_blueprint_v4 JSON: ${filePath}`);
  }
  return parsed as MonthlyExamBlueprint;
}

export interface ExamDraftCommandInput {
  testName: string;
  testgubunNo: string;
  candidatesPath: string;
  wrongHistoryPath?: string;
  targetCount?: number;
  maxItems?: number;
  boostWrongHistory?: boolean;
  preserveInputOrder?: boolean;
  privateChk?: string;
  outPath?: string;
}

export interface ExamDraftCommandOutput {
  blueprint: MonthlyExamBlueprint;
  blueprintSha256: string;
  savedToPath?: string;
  writesAttempted: 0;
}

/** `edu-ops exam draft`: builds local JSON blueprint (`fa` `testgubun=1161|1260|...`) with 0 LMS writes. */
export function runExamDraft(input: ExamDraftCommandInput): ExamDraftCommandOutput {
  const checked = ['exam draft'];
  try {
    if (!input.testName) {
      refuse('invalid_input', 'tool_input_invalid', checked, 'Pass --test-name <name>.');
    }
    if (!input.testgubunNo) {
      refuse('invalid_input', 'invalid_test_gubun', checked, 'Pass --test-gubun <1161|1260|...>.');
    }
    if (!input.candidatesPath) {
      refuse('invalid_input', 'tool_input_invalid', checked, 'Pass --candidates <json-file>.');
    }

    const rawCandidates = readJsonFile(input.candidatesPath, checked);
    let candidates: CandidateExamItem[];
    let inlineWrongHistory: WrongHistoryEntry[] | undefined;
    if (Array.isArray(rawCandidates)) {
      candidates = rawCandidates as CandidateExamItem[];
    } else if (rawCandidates && typeof rawCandidates === 'object') {
      const obj = rawCandidates as Record<string, unknown>;
      candidates = Array.isArray(obj.candidates) ? (obj.candidates as CandidateExamItem[]) : [];
      if (Array.isArray(obj.wrongHistory)) {
        inlineWrongHistory = obj.wrongHistory as WrongHistoryEntry[];
      }
    } else {
      refuse('invalid_input', 'tool_input_invalid', checked, 'Candidates file must be an array or {candidates, wrongHistory}.');
    }

    let wrongHistory = inlineWrongHistory;
    if (input.wrongHistoryPath) {
      const rawWrong = readJsonFile(input.wrongHistoryPath, checked);
      if (!Array.isArray(rawWrong)) {
        refuse('invalid_input', 'tool_input_invalid', checked, 'Wrong-history file must be a JSON array.');
      }
      wrongHistory = [...(wrongHistory ?? []), ...(rawWrong as WrongHistoryEntry[])];
    }

    const blueprint = createMonthlyExamBlueprint({
      testName: input.testName,
      testgubunNo: input.testgubunNo,
      candidates,
      wrongHistory,
      targetCount: input.targetCount,
      maxItems: input.maxItems,
      boostWrongHistory: input.boostWrongHistory,
      preserveInputOrder: input.preserveInputOrder,
      ...(input.privateChk !== undefined ? { private_chk: input.privateChk } : {}),
    });

    if (input.outPath) {
      writeFileSync(input.outPath, JSON.stringify(blueprint, null, 2) + '\n', { mode: 0o600 });
    }

    return redactSensitive({
      blueprint,
      blueprintSha256: blueprint.blueprintSha256,
      ...(input.outPath ? { savedToPath: input.outPath } : {}),
      writesAttempted: 0,
    });
  } catch (error) {
    mapExamRefusal(error, checked);
  }
}

export interface ExamCurateCommandInput {
  draftPath: string;
  opsPath?: string;
  opJsonStrings?: readonly string[];
  removeKeys?: readonly string[];
  setPointsPairs?: readonly string[];
  reorderOmr?: boolean;
  outPath?: string;
  inPlace?: boolean;
}

export interface ExamCurateCommandOutput {
  blueprint: MonthlyExamBlueprint;
  blueprintSha256: string;
  opsApplied: number;
  savedToPath?: string;
  writesAttempted: 0;
}

/** `edu-ops exam curate`: applies deterministic `add|remove|swap|reorder|set_points` ops to a local JSON blueprint. 0 LMS writes. */
export function runExamCurate(input: ExamCurateCommandInput): ExamCurateCommandOutput {
  const checked = ['exam curate'];
  try {
    if (!input.draftPath) {
      refuse('invalid_input', 'tool_input_invalid', checked, 'Pass --draft <blueprint.json>.');
    }
    const blueprint = readBlueprintFile(input.draftPath, checked);
    const ops: CurationOp[] = [];

    if (input.opsPath) {
      const parsedOps = readJsonFile(input.opsPath, checked);
      if (Array.isArray(parsedOps)) {
        ops.push(...(parsedOps as CurationOp[]));
      } else if (parsedOps && typeof parsedOps === 'object' && Array.isArray((parsedOps as Record<string, unknown>).ops)) {
        ops.push(...((parsedOps as { ops: CurationOp[] }).ops));
      } else {
        refuse('invalid_input', 'tool_input_invalid', checked, 'Ops file must be a JSON array or {ops: [...]}.');
      }
    }

    for (const rawOp of input.opJsonStrings ?? []) {
      let parsed: unknown;
      try {
        parsed = JSON.parse(rawOp);
      } catch {
        refuse('invalid_input', 'tool_input_invalid', checked, 'Invalid JSON passed to --op-json.');
      }
      if (Array.isArray(parsed)) {
        ops.push(...(parsed as CurationOp[]));
      } else if (parsed && typeof parsed === 'object') {
        ops.push(parsed as CurationOp);
      } else {
        refuse('invalid_input', 'tool_input_invalid', checked, 'Expected JSON object or array for --op-json.');
      }
    }

    for (const key of input.removeKeys ?? []) {
      ops.push({ op: 'remove', key });
    }

    if (input.setPointsPairs && input.setPointsPairs.length > 0) {
      const pointsByKey: Record<string, number> = {};
      for (const pair of input.setPointsPairs) {
        const eq = pair.indexOf('=');
        if (eq <= 0) {
          refuse('invalid_input', 'tool_input_invalid', checked, 'Use --set-points <key>=<points>.');
        }
        const key = pair.slice(0, eq).trim();
        const pts = Number(pair.slice(eq + 1).trim());
        if (!key || !Number.isFinite(pts)) {
          refuse('invalid_input', 'tool_input_invalid', checked, 'Invalid --set-points pair.');
        }
        pointsByKey[key] = pts;
      }
      ops.push({ op: 'set_points', pointsByKey });
    }

    if (input.reorderOmr) {
      ops.push({ op: 'reorder', strategy: 'omr' });
    }

    const updated = curateBlueprint(blueprint, ops);
    const writePath = input.outPath ?? (input.inPlace ? input.draftPath : undefined);
    if (writePath) {
      writeFileSync(writePath, JSON.stringify(updated, null, 2) + '\n', { mode: 0o600 });
    }

    return redactSensitive({
      blueprint: updated,
      blueprintSha256: updated.blueprintSha256,
      opsApplied: ops.length,
      ...(writePath ? { savedToPath: writePath } : {}),
      writesAttempted: 0,
    });
  } catch (error) {
    mapExamRefusal(error, checked);
  }
}

/**
 * Runs one exam send under its durable record (specs/edu-ops/send-attempts.md): recorded before the first request, refused while an
 * earlier one of the same paper (or of a pupil of the same assignment) is uncertain, closed when nothing left.
 */
async function withExamAttempt<T extends object>(
  rt: ExamCommandRuntime,
  exam: ExamPlanLike,
  planPath: string | undefined,
  checked: readonly string[],
  /** `wired`: `rt` with the wire on which the send hears the status of its creating request. */
  run: (send: SendAttempt, wired: ExamCommandRuntime) => Promise<T>,
): Promise<T & { attempt: SendAttemptView; reconcileCommand: string }> {
  const now = rt.now ?? Date.now;
  const reconcileCommand = `edu-ops exam reconcile --plan ${planPath ?? '<plan file; --dry-run --plan-out writes it again>'}`;
  const send = beginSend(
    { ledgerPath: rt.attemptLedgerPath, now },
    examTargetOf(exam, seoulDateString(now())),
    {
      checked,
      reconcileCommand: (earlier) => (madeByAnotherPlan(exam, earlier) ? `edu-ops exam reconcile --plan <the plan file with planSha256 ${earlier.reviewToken}>` : reconcileCommand),
      onConfirmed: onConfirmedExam(exam.kind),
    },
  );
  try {
    const output = await run(send, { ...rt, transport: hearingTransport(rt.transport ?? fetch, () => [send]) });
    return { ...output, attempt: send.view(), reconcileCommand };
  } finally {
    send.end();
  }
}

async function withExamSaveTransport<T>(
  rt: ExamCommandRuntime,
  fn: (transport: MonthlyExamSaveTransport) => Promise<T>,
): Promise<T> {
  if (rt.examSaveTransport) return fn(rt.examSaveTransport);
  return runInRequestMode('write', () =>
    executeWithOwnerSession({
      mode: 'write',
      principal: rt.principal,
      credential: rt.credential,
      transport: rt.transport ?? fetch,
      sessionCache: null,
      noSessionCache: true,
      run: (client) =>
        fn({
          async requireFreshAuth() {
            if (!client.exportSessionCookie()) throw new GatedWriteRefusal('authentication_required');
          },
          readRoute: (path) => client.readExamRoute(path),
          readPaperExamList: (paperNo) => client.readPaperExamList(paperNo),
          writeGet: (path) => client.writeExamGet(path),
          writeMultipart: (path, members) => client.writeExamMultipart(path, members),
        }),
    }),
  );
}

async function withExamAssignTransport<T>(
  rt: ExamCommandRuntime,
  fn: (transport: MonthlyExamAssignTransport) => Promise<T>,
): Promise<T> {
  if (rt.examAssignTransport) return fn(rt.examAssignTransport);
  return runInRequestMode('write', () =>
    executeWithOwnerSession({
      mode: 'write',
      principal: rt.principal,
      credential: rt.credential,
      transport: rt.transport ?? fetch,
      sessionCache: null,
      noSessionCache: true,
      run: (client) =>
        fn({
          async requireFreshAuth() {
            if (!client.exportSessionCookie()) throw new GatedWriteRefusal('authentication_required');
          },
          readHangRoute: (path) => client.readExamRoute(path),
          writeHangGet: (path) => client.writeExamGet(path),
        }),
    }),
  );
}

export interface ExamSaveCommandInput {
  draftPath: string;
  planPath?: string;
  planOutPath?: string;
  allowNon100Points?: boolean;
  dryRun?: boolean;
  approve?: string;
}

export interface ExamSaveCommandOutput {
  dryRun: boolean;
  plan?: MonthlyExamSavePlan;
  planSha256: string;
  savedPlanPath?: string;
  result?: SaveMonthlyExamPaperResult;
  attempt?: SendAttemptView;
  reconcileCommand?: string;
}

/**
 * `edu-ops exam save`: Decoupled Steps A+B ONLY (`Auto -> SaveMunhang -> CheckMunhang -> Save`, 0 `TestHangServlet` calls).
 * - `--dry-run`: 0 HTTP calls, emits deterministic `planSha256`.
 * - Live: requires `--approve <planSha256>`, returns allocated `paperNo` with `assigned: false`, `testHangCalls: 0`.
 */
export async function runExamSave(
  rt: ExamCommandRuntime,
  input: ExamSaveCommandInput,
): Promise<ExamSaveCommandOutput> {
  const checked = ['exam save'];
  try {
    if (!input.draftPath) {
      refuse('invalid_input', 'tool_input_invalid', checked, 'Pass --draft <blueprint.json>.');
    }
    const blueprint = readBlueprintFile(input.draftPath, checked);
    const nowMs = rt.now?.() ?? Date.now();

    const computedPlan = planMonthlyExamSave(blueprint, {
      now: nowMs,
      expectedWireHashes: rt.expectedWireHashes,
      allowNon100Points: input.allowNon100Points,
    });

    if (input.dryRun) {
      if (input.planOutPath) {
        writeFileSync(input.planOutPath, JSON.stringify(computedPlan, null, 2) + '\n', { mode: 0o600 });
      }
      return redactSensitive({
        dryRun: true,
        plan: computedPlan,
        planSha256: computedPlan.planSha256,
        ...(input.planOutPath ? { savedPlanPath: input.planOutPath } : {}),
      });
    }

    if (!input.approve || !/^[a-f0-9]{64}$/.test(input.approve)) {
      throw new GatedWriteRefusal('user_approval_required');
    }

    let plan = computedPlan;
    if (input.planPath) {
      const loaded = readJsonFile(input.planPath, checked) as Record<string, unknown>;
      if (!loaded || typeof loaded !== 'object' || loaded.protocol !== 'monthly_exam_save_ab_v4') {
        refuse('invalid_input', 'tool_input_invalid', checked, 'Invalid save plan JSON.');
      }
      plan = loaded as unknown as MonthlyExamSavePlan;
    }

    if (plan.planSha256 !== computedPlan.planSha256 || input.approve !== computedPlan.planSha256) {
      throw new GatedWriteRefusal('approval_plan_mismatch');
    }
    const expiresMs = Date.parse(plan.expiresAt);
    if (!Number.isFinite(expiresMs) || nowMs > expiresMs) {
      throw new GatedWriteRefusal('approval_expired');
    }

    return await withExamAttempt(rt, { kind: 'save', plan: computedPlan }, input.planPath, checked, async (send, wired) => {
      const result = await withExamSaveTransport(wired, (transport) =>
        saveMonthlyExamPaper(recordPaperSave(send, transport), {
          blueprint,
          plan,
          approvedPlanSha256: input.approve,
          now: nowMs,
          expectedWireHashes: rt.expectedWireHashes,
          allowNon100Points: input.allowNon100Points,
        }),
      );
      send.assertRecorded();
      if (result.status === 'saved_unassigned') send.confirm(result.paperNo);
      return redactSensitive({ dryRun: false, planSha256: computedPlan.planSha256, result });
    });
  } catch (error) {
    mapExamRefusal(error, checked);
  }
}

export interface ExamAssignCommandInput {
  planPath?: string;
  planOutPath?: string;
  draftPath?: string;
  paperNo?: string;
  testName?: string;
  munhangCount?: number;
  targetsPath?: string;
  targetJsonStrings?: readonly string[];
  start?: string;
  end?: string;
  testingMinutes?: number;
  dryRun?: boolean;
  approve?: string;
}

export interface ExamAssignCommandOutput {
  dryRun: boolean;
  plan?: MonthlyExamAssignPlan;
  planSha256: string;
  savedPlanPath?: string;
  result?: AssignMonthlyExamPaperResult;
  attempt?: SendAttemptView;
  reconcileCommand?: string;
}

/**
 * `edu-ops exam assign`: Decoupled Step C ONLY (`TestHangServlet`, 0 `TestPageRegServlet` calls, student-only `iden=1`).
 * - `--dry-run`: 0 HTTP calls, emits deterministic `planSha256`.
 * - Live: requires `--approve <planSha256>`, returns `assigned_confirmed` with `testPageRegCalls: 0`.
 */
export async function runExamAssign(
  rt: ExamCommandRuntime,
  input: ExamAssignCommandInput,
): Promise<ExamAssignCommandOutput> {
  const checked = ['exam assign'];
  try {
    const nowMs = rt.now?.() ?? Date.now();
    let plan: MonthlyExamAssignPlan;

    if (input.planPath) {
      const loaded = readJsonFile(input.planPath, checked) as Record<string, unknown>;
      if (!loaded || typeof loaded !== 'object' || loaded.protocol !== 'monthly_exam_assign_c_v4') {
        refuse('invalid_input', 'tool_input_invalid', checked, 'Invalid assign plan JSON.');
      }
      plan = loaded as unknown as MonthlyExamAssignPlan;
    } else {
      let testName = input.testName;
      let munhangCount = input.munhangCount;
      if (input.draftPath) {
        const bp = readBlueprintFile(input.draftPath, checked);
        testName = testName ?? bp.testName;
        munhangCount = munhangCount ?? bp.items.length;
      }

      const targets: MonthlyExamAssignTargetInput[] = [];
      if (input.targetsPath) {
        const rawTargets = readJsonFile(input.targetsPath, checked);
        if (Array.isArray(rawTargets)) {
          targets.push(...(rawTargets as MonthlyExamAssignTargetInput[]));
        } else if (rawTargets && typeof rawTargets === 'object' && Array.isArray((rawTargets as Record<string, unknown>).targets)) {
          targets.push(...((rawTargets as { targets: MonthlyExamAssignTargetInput[] }).targets));
        } else {
          refuse('invalid_input', 'tool_input_invalid', checked, 'Targets file must be a JSON array or {targets: [...]}.');
        }
      }
      for (const rawTarget of input.targetJsonStrings ?? []) {
        let parsed: unknown;
        try {
          parsed = JSON.parse(rawTarget);
        } catch {
          refuse('invalid_input', 'tool_input_invalid', checked, 'Invalid JSON passed to --target-json.');
        }
        if (Array.isArray(parsed)) {
          targets.push(...(parsed as MonthlyExamAssignTargetInput[]));
        } else if (parsed && typeof parsed === 'object') {
          targets.push(parsed as MonthlyExamAssignTargetInput);
        } else {
          refuse('invalid_input', 'tool_input_invalid', checked, 'Expected JSON object or array for --target-json.');
        }
      }

      plan = planMonthlyExamAssign(
        {
          paperNo: input.paperNo ?? '',
          testName: testName ?? '',
          munhangCount: munhangCount ?? 0,
          targets,
          start: input.start ?? '',
          end: input.end ?? '',
          testingMinutes: input.testingMinutes ?? 0,
        },
        { now: nowMs, expectedWireHashes: rt.expectedWireHashes },
      );
    }

    if (input.dryRun) {
      if (input.planOutPath) {
        writeFileSync(input.planOutPath, JSON.stringify(plan, null, 2) + '\n', { mode: 0o600 });
      }
      return redactSensitive({
        dryRun: true,
        plan,
        planSha256: plan.planSha256,
        ...(input.planOutPath ? { savedPlanPath: input.planOutPath } : {}),
      });
    }

    if (!input.approve || !/^[a-f0-9]{64}$/.test(input.approve)) {
      throw new GatedWriteRefusal('user_approval_required');
    }

    const recomputed = planMonthlyExamAssign(
      {
        paperNo: plan.paperNo,
        testName: plan.testName,
        munhangCount: plan.munhangCount,
        targets: plan.targets,
        start: plan.start,
        end: plan.end,
        testingMinutes: plan.testingMinutes,
      },
      { now: nowMs, expectedWireHashes: rt.expectedWireHashes },
    );
    if (plan.planSha256 !== recomputed.planSha256 || input.approve !== recomputed.planSha256) {
      throw new GatedWriteRefusal('approval_plan_mismatch');
    }
    const expiresMs = Date.parse(plan.expiresAt);
    if (!Number.isFinite(expiresMs) || nowMs > expiresMs) {
      throw new GatedWriteRefusal('approval_expired');
    }

    return await withExamAttempt(rt, { kind: 'assign', plan: recomputed }, input.planPath, checked, async (send, wired) => {
      const result = await withExamAssignTransport(wired, (transport) =>
        assignMonthlyExamPaper(recordAssign(send, recomputed.paperNo, transport), {
          plan,
          approvedPlanSha256: input.approve,
          now: nowMs,
          expectedWireHashes: rt.expectedWireHashes,
        }),
      );
      send.assertRecorded();
      if (result.status === 'assigned_confirmed') send.confirm(result.paperNo);
      return redactSensitive({ dryRun: false, planSha256: recomputed.planSha256, result });
    });
  } catch (error) {
    mapExamRefusal(error, checked);
  }
}

export interface ExamPoolSaveCommandInput {
  draftPath: string;
  title1?: string;
  title2: string;
  keywordTitle?: string;
  planPath?: string;
  planOutPath?: string;
  dispatchOutPath?: string;
  dryRun?: boolean;
  approve?: string;
}

export interface ReusableTestPoolSavePlan {
  protocol: 'reusable_test_pool_save_v1';
  schemaVersion: 'academy.reusable-test-pool-create/1';
  title1: string;
  title2: string;
  keywordTitle: string;
  rows: readonly { lectureKey: string; outerLectureKey: string; variant: 'sbj' | 'des' }[];
  itemCount: number;
  bodySha256: string;
  selectionSha256: string;
  planSha256: string;
  createdAt: string;
  expiresAt: string;
  writesAttempted: 0;
  automaticRetryAllowed: false;
}

export interface ExamPoolSaveCommandOutput {
  dryRun: boolean;
  plan?: ReusableTestPoolSavePlan;
  planSha256: string;
  savedPlanPath?: string;
  dispatchPath?: string;
  attempt?: SendAttemptView;
  reconcileCommand?: string;
  result?: Record<string, unknown> & { effectStatus?: string; reasonCode?: string };
}

const POOL_PLAN_TTL_MS = 15 * 60 * 1000;

function buildReusablePoolPlan(
  blueprint: MonthlyExamBlueprint,
  title1: string,
  title2: string,
  keywordTitle: string,
  nowMs: number,
  checked: readonly string[],
): { input: ReusableTestPoolInput; plan: ReusableTestPoolSavePlan } {
  const rows = blueprint.items.map((item) => {
    if (item.type !== 'sbj' && item.type !== 'des') {
      refuse('invalid_input', 'reusable_pool_input_invalid', checked, `Reusable test pool supports only sbj/des variants (got ${item.type} for ${item.key}).`);
    }
    if (!item.outerLectureKey) {
      refuse('invalid_input', 'reusable_pool_identity_invalid', checked, `Item ${item.key} is missing outerLectureKey required by TestPoolServlet SaveTestPool.`);
    }
    return {
      lectureKey: item.key,
      outerLectureKey: item.outerLectureKey,
      variant: item.type as 'sbj' | 'des',
    };
  });

  const poolInput: ReusableTestPoolInput = {
    schemaVersion: 'academy.reusable-test-pool-create/1',
    title1,
    title2,
    keywordTitle,
    rows,
  };

  let req: ReturnType<typeof reusableTestPoolRequest>;
  try {
    req = reusableTestPoolRequest(poolInput);
  } catch (error) {
    const code = error instanceof Error && /^[a-z_]{1,100}$/.test(error.message) ? error.message : 'reusable_pool_input_invalid';
    refuse(
      'invalid_input',
      code,
      checked,
      code === 'reusable_pool_row_count_invalid'
        ? `A reusable test pool takes 1 to ${MAX_REUSABLE_POOL_ROWS} items (got ${rows.length}).`
        : `Reusable test pool input refused: ${code}.`,
    );
  }

  const planSha256 = sha256Hex(canonicalJson({
    protocol: 'reusable_test_pool_save_v1',
    schemaVersion: poolInput.schemaVersion,
    title1: req.title1,
    title2: req.title2,
    keywordTitle: req.keywordTitle,
    rows: req.rows,
    bodySha256: req.bodySha256,
  }));

  return {
    input: poolInput,
    plan: {
      protocol: 'reusable_test_pool_save_v1',
      schemaVersion: 'academy.reusable-test-pool-create/1',
      title1: req.title1,
      title2: req.title2,
      keywordTitle: req.keywordTitle,
      rows: req.rows,
      itemCount: req.rows.length,
      bodySha256: req.bodySha256,
      selectionSha256: req.selectionSha256,
      planSha256,
      createdAt: new Date(nowMs).toISOString(),
      expiresAt: new Date(nowMs + POOL_PLAN_TTL_MS).toISOString(),
      writesAttempted: 0,
      automaticRetryAllowed: false,
    },
  };
}

/**
 * `edu-ops exam pool-save`: Save an exam of 1 to 60 items to the reusable test pool (`TestPoolServlet` / `etest`).
 * - `--dry-run`: 0 HTTP calls, validates the sbj/des rows with `outerLectureKey`, emits deterministic `planSha256`.
 * - Live: requires `--approve <planSha256>`, records the attempt and the dispatch journal before the POST, and verifies readback.
 */
export async function runExamPoolSave(
  rt: ExamCommandRuntime,
  input: ExamPoolSaveCommandInput,
): Promise<ExamPoolSaveCommandOutput> {
  const checked = ['exam pool-save'];
  try {
    if (!input.draftPath) {
      refuse('invalid_input', 'tool_input_invalid', checked, 'Pass --draft <blueprint-json>.');
    }
    const blueprint = readBlueprintFile(input.draftPath, checked);
    const title1 = input.title1 ?? blueprint.testName;
    const title2 = input.title2;
    const keywordTitle = input.keywordTitle ?? '';
    if (!title2) {
      refuse('invalid_input', 'reusable_pool_title_invalid', checked, 'Pass --title2 <subtitle>.');
    }

    const nowMs = rt.now?.() ?? Date.now();
    const { input: poolInput, plan: computedPlan } = buildReusablePoolPlan(blueprint, title1, title2, keywordTitle, nowMs, checked);

    if (input.dryRun) {
      if (input.planOutPath) {
        writeFileSync(input.planOutPath, JSON.stringify(computedPlan, null, 2) + '\n', { mode: 0o600 });
      }
      return redactSensitive({
        dryRun: true,
        plan: computedPlan,
        planSha256: computedPlan.planSha256,
        ...(input.planOutPath ? { savedPlanPath: input.planOutPath } : {}),
      });
    }

    if (!input.approve || !/^[a-f0-9]{64}$/.test(input.approve)) {
      throw new GatedWriteRefusal('user_approval_required');
    }

    let plan = computedPlan;
    if (input.planPath) {
      const loaded = readJsonFile(input.planPath, checked) as Record<string, unknown>;
      if (!loaded || typeof loaded !== 'object' || loaded.protocol !== 'reusable_test_pool_save_v1') {
        refuse('invalid_input', 'tool_input_invalid', checked, 'Invalid pool-save plan JSON.');
      }
      plan = loaded as unknown as ReusableTestPoolSavePlan;
    }

    if (plan.planSha256 !== computedPlan.planSha256 || input.approve !== computedPlan.planSha256) {
      throw new GatedWriteRefusal('approval_plan_mismatch');
    }
    const expiresMs = Date.parse(plan.expiresAt);
    if (!Number.isFinite(expiresMs) || nowMs > expiresMs) {
      throw new GatedWriteRefusal('approval_expired');
    }

    const dispatchPath =
      input.dispatchOutPath ??
      join(dirname(input.planPath ?? input.draftPath), `reusable-pool-dispatch-${computedPlan.planSha256.slice(0, 12)}.json`);

    const exam: ExamPlanLike = { kind: 'pool', input: poolInput, planSha256: computedPlan.planSha256, bodySha256: computedPlan.bodySha256 };
    return await withExamAttempt(rt, exam, input.planPath, checked, async (send, wired) => {
      const beforeDispatch = async (admission: ReusablePoolDispatch): Promise<void> => {
        writeFileSync(
          dispatchPath,
          JSON.stringify({ ...admission, planSha256: computedPlan.planSha256, recordedAt: new Date(rt.now?.() ?? Date.now()).toISOString() }, null, 2) + '\n',
          { mode: 0o600 },
        );
        // Last, right before the POST: whatever fails above has sent nothing.
        send.dispatching();
      };
      const onCreated = (poolNo: string): void => send.answered(poolNo);
      try {
        const rawResult = rt.poolSaveRunner
          ? await rt.poolSaveRunner(poolInput, beforeDispatch, onCreated)
          : await runInRequestMode('write', () =>
              executeWithOwnerSession({
                mode: 'write',
                principal: rt.principal,
                credential: rt.credential,
                transport: wired.transport!,
                expectedPagePins: rt.expectedPagePins,
                sessionCache: null,
                noSessionCache: true,
                run: (client) => client.createReusableTestPool(poolInput, beforeDispatch, onCreated),
              }),
            );
        const poolNo = (rawResult as { poolNo?: unknown }).poolNo;
        send.confirm(typeof poolNo === 'string' ? poolNo : null);
        return redactSensitive({
          dryRun: false,
          planSha256: computedPlan.planSha256,
          dispatchPath,
          result: { ...(rawResult as Record<string, unknown>), effectStatus: 'confirmed' },
        });
      } catch (error) {
        if (!(error instanceof ReusableTestPoolCreateFailure)) throw error;
        send.assertRecorded();
        if (!error.dispatchAttempted) {
          send.neverLeft();
          throw new EduOpsError(EXIT_UNAVAILABLE, 'parser_drift', error.code, checked, `Reusable test pool preflight failed (${error.code}) before dispatch; 0 writes sent.`);
        }
        // The POST was answered and no pool number could be read from the answer: its text (the digest is known), or it was refused unread.
        if (error.poolNo === null) {
          if (error.saveResponseSha256 !== null) send.answeredUnreadably();
          else send.answerNotRead();
        }
        return redactSensitive({
          dryRun: false,
          planSha256: computedPlan.planSha256,
          dispatchPath,
          result: {
            status: 'uncertain',
            effectStatus: 'uncertain',
            reasonCode: error.code,
            phase: error.phase,
            poolNo: error.poolNo,
            membershipVerified: error.membershipVerified,
            httpStatus: error.httpStatus,
            saveResponseSha256: error.saveResponseSha256,
            automaticRetryAllowed: false,
          },
        });
      }
    });
  } catch (error) {
    mapExamRefusal(error, checked);
  }
}

export interface ExamReconcileCommandInput {
  planPath?: string;
  /** The teacher's side says that the plan is gone and cannot be written again: no read is possible any more. */
  planLost?: boolean;
  abandon?: string;
  approve?: string;
}

/** The send a saved plan stands for, or a refusal when the file is no exam plan or was changed. An expired plan still names it. */
function examOfPlan(rt: ExamCommandRuntime, planPath: string, checked: readonly string[]): ExamPlanLike {
  const loaded = (readJsonFile(planPath, checked) ?? {}) as Record<string, unknown>;
  const changed = (): never => refuse('invalid_input', 'approval_plan_mismatch', checked, 'The plan file does not carry the planSha256 of its content; write the plan again with --dry-run --plan-out.');
  if (loaded.protocol === 'monthly_exam_save_ab_v4') {
    const plan = loaded as unknown as MonthlyExamSavePlan;
    if (!Array.isArray(plan.items) || plan.family !== 'fa' || computeMonthlyExamSavePlanSha256(plan) !== plan.planSha256) changed();
    return { kind: 'save', plan };
  }
  if (loaded.protocol === 'monthly_exam_assign_c_v4') {
    const { paperNo, testName, munhangCount, targets, start, end, testingMinutes, planSha256 } = loaded as unknown as MonthlyExamAssignPlan;
    const plan = planMonthlyExamAssign({ paperNo, testName, munhangCount, targets, start, end, testingMinutes }, { now: rt.now?.(), expectedWireHashes: rt.expectedWireHashes });
    if (plan.planSha256 !== planSha256) changed();
    return { kind: 'assign', plan };
  }
  if (loaded.protocol === 'reusable_test_pool_save_v1') {
    const { title1, title2, keywordTitle, rows, bodySha256, planSha256 } = loaded as unknown as ReusableTestPoolSavePlan;
    const input: ReusableTestPoolInput = { schemaVersion: 'academy.reusable-test-pool-create/1', title1, title2, keywordTitle, rows };
    let body: string | null = null;
    try {
      body = reusableTestPoolRequest(input).bodySha256;
    } catch {
      body = null;
    }
    if (body === null || body !== bodySha256 || !/^[a-f0-9]{64}$/.test(planSha256)) changed();
    return { kind: 'pool', input, planSha256, bodySha256 };
  }
  return refuse('invalid_input', 'exam_plan_invalid', checked, 'Pass the plan file of exam save, exam pool-save or exam assign (--dry-run --plan-out <file>).');
}

/** What the teacher is told of a paper that has its name and no items, before anything else is written. */
const emptyShellLine = (paperNo: string): string =>
  `시험지 ${paperNo}번은 이름만 있고 문항이 하나도 없는 빈 시험지입니다. 지금은 읽기만 했고 아무것도 쓰지 않았습니다. 선생님이 확인하시기 전에는 다시 저장하지 않습니다.`;

const EXAM_SEND_TOOLS: ReadonlySet<string> = new Set([SEND_LEDGER_TOOLS.examSave, SEND_LEDGER_TOOLS.examPool, SEND_LEDGER_TOOLS.examAssign]);

/**
 * `edu-ops exam reconcile [--plan <file>]`: settles the recorded attempts of that plan's paper, pool or assignment by reading the server
 * (0 LMS writes). Without --plan it lists every open exam attempt with 0 LMS requests, because the ledger holds digests and no titles; such an
 * attempt can be closed only with --plan-lost, which says that the plan cannot be written again.
 */
export async function runExamReconcile(
  rt: ExamCommandRuntime & { reader: () => ReaderRuntime },
  input: ExamReconcileCommandInput,
): Promise<Record<string, unknown>> {
  const checked = ['exam reconcile'];
  try {
    if (input.planPath && input.planLost) refuse('invalid_input', 'tool_input_invalid', ['--plan', '--plan-lost'], 'Pass --plan <file>, or --plan-lost when that file is gone, not both.');
    const now = rt.now ?? Date.now;
    const exam = input.planPath ? examOfPlan(rt, input.planPath, checked) : null;
    const target = exam ? examTargetOf(exam, seoulDateString(now())) : null;
    const answer = await reconcileSends(
      { ledgerPath: rt.attemptLedgerPath, now },
      {
        checked,
        matches: (attempt) => (target ? sameSendTarget(attempt, target) : EXAM_SEND_TOOLS.has(attempt.tool) && attempt.state === 'open'),
        observe: async (attempt) =>
          exam
            ? (await withReadOnlyLmsClient(rt.reader(), (client) => observeExam(client, exam, attempt, now()))).value
            : input.planLost
              ? { seen: 'unclear', reason: 'plan_lost' }
              : { seen: 'unread', reason: 'not_read_without_plan' },
        howToRead: (attempt) =>
          `Read the server first, with the plan that made attempt ${attempt.attemptId}: edu-ops exam reconcile --plan <the plan file with planSha256 ${attempt.reviewToken}> (exam save, pool-save or assign --dry-run --plan-out writes it again from the same input). Only when that plan cannot be written again: edu-ops exam reconcile --plan-lost.`,
        abandon: input.abandon,
        approve: input.approve,
        command: `edu-ops exam reconcile${input.planPath ? ' --plan ' + input.planPath : input.planLost ? ' --plan-lost' : ''}`,
      },
    );
    const shell = (answer.attempts as ReconciledAttempt[]).find((a) => a.reason === 'empty_shell');
    return shell?.serverKey ? { ...answer, nextAction: `${emptyShellLine(shell.serverKey)} ${answer.nextAction}` } : answer;
  } catch (error) {
    mapExamRefusal(error, checked);
  }
}
