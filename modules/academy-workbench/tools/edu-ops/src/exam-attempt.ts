import type { AcademyHttpClient } from '../../../../../apps/academy/dc-gang-a/src/lms/academyHttpClient.ts';
import {
  assignPath,
  autoModifyPath,
  parseAutoModify,
  parseSaveLogic,
  parseValidate,
  studentKeysOfTargets,
  validateNamesAll,
} from '../../../../../apps/academy/dc-gang-a/src/lms/examPaperWrite.ts';
import {
  SEND_LEDGER_TOOLS,
  canonicalJson,
  sha256Hex,
  type AttemptRecord,
} from '../../../../../apps/academy/dc-gang-a/src/lms/gatedWriteLedger.ts';
import type {
  MonthlyExamAssignPlan,
  MonthlyExamAssignTransport,
  MonthlyExamSavePlan,
  MonthlyExamSaveTransport,
} from '../../../../../apps/academy/dc-gang-a/src/lms/monthlyExamCuration.ts';
import type { ReusableTestPoolInput } from '../../../../../apps/academy/dc-gang-a/src/lms/reusableTestPoolProtocol.ts';
import type { TestPoolItem } from '../../../../../apps/academy/dc-gang-a/src/lms/testPoolListProtocol.ts';
import { serverKeyOf, unreadablePage, type BeginSendRules, type Observation, type SendAttempt, type SendTarget } from './attempt-ledger.ts';
import { MAX_POOL_PAGES, walkTestPools } from './paper-pools.ts';
import { addDays } from './types.ts';

/**
 * The three exam sends of edu-ops as attempts (specs/edu-ops/send-attempts.md): what each may send once, the record around its write
 * requests, and the read that settles it. Nothing here writes to the LMS by itself.
 */
export type ExamPlanLike =
  | { kind: 'save'; plan: MonthlyExamSavePlan }
  | { kind: 'pool'; input: ReusableTestPoolInput; planSha256: string; bodySha256: string }
  | { kind: 'assign'; plan: MonthlyExamAssignPlan };

/** The paper itself: its name, kind and items in order. The wire hashes of a plan are not part of it, or a page change would hide a double. */
export function examTargetOf(exam: ExamPlanLike, day: string): SendTarget {
  if (exam.kind === 'save') {
    const { plan } = exam;
    const digest = sha256Hex(canonicalJson({ family: plan.family, testName: plan.testName, testgubunNo: plan.testgubunNo, items: plan.items }));
    return { tool: SEND_LEDGER_TOOLS.examSave, scopeKey: `exam-save:${digest}`, day, planSha256: plan.planSha256, contentSha256: digest };
  }
  if (exam.kind === 'pool') {
    const { title1, title2, rows } = exam.input;
    const digest = sha256Hex(canonicalJson({ title1, title2, rows }));
    return { tool: SEND_LEDGER_TOOLS.examPool, scopeKey: `exam-pool:${digest}`, day, planSha256: exam.planSha256, contentSha256: exam.bodySha256 };
  }
  const { plan } = exam;
  return {
    tool: SEND_LEDGER_TOOLS.examAssign,
    scopeKey: `exam-assign:${plan.paperNo}`,
    day,
    planSha256: plan.planSha256,
    contentSha256: sha256Hex(canonicalJson({ paperNo: plan.paperNo, targets: plan.targetStrings, start: plan.start, end: plan.end, testingMinutes: plan.testingMinutes })),
    targets: plan.targetStrings,
  };
}

/** A paper or pool cannot be asked for by its content, so the ledger itself refuses a second one; an assignment is refused by `Validate`. */
export function onConfirmedExam(kind: ExamPlanLike['kind']): BeginSendRules['onConfirmed'] {
  if (kind === 'assign') return () => null;
  const [reasonCode, name, field] = kind === 'save' ? ['exam_paper_already_saved', 'paper', 'paperNo'] : ['exam_pool_already_saved', 'pool', 'poolNo'];
  return (attempt) => ({
    reasonCode: reasonCode!,
    nextAction: `This ${name} is on the server already (${field} ${serverKeyOf(attempt) ?? 'unknown'}, saved ${attempt.day}); use it. A second copy needs another title. Nothing was sent.`,
  });
}

// ---- the record around the write requests ---------------------------------------------------------------------------

/**
 * A paper save writes three times: `Auto` reserves a number (covered by before_write), `SaveMunhang` lists the items under it (step A),
 * and `Save` makes the paper (step B). The number is durable from step A on, so a later run can ask for exactly this paper.
 */
export function recordPaperSave(send: SendAttempt, inner: MonthlyExamSaveTransport): MonthlyExamSaveTransport {
  return {
    requireFreshAuth: () => inner.requireFreshAuth(),
    readRoute: (path) => inner.readRoute(path),
    readPaperExamList: (paperNo) => inner.readPaperExamList(paperNo),
    async writeGet(path) {
      const query = new URLSearchParams(path.slice(path.indexOf('?') + 1));
      if (query.get('reqCmd') === 'SaveMunhang') send.dispatching({ examStep: 'A', testno: query.get('p_original_testno') ?? undefined });
      return inner.writeGet(path);
    },
    async writeMultipart(path, members) {
      const testno = members.find(([name]) => name === 'p_original_testno')?.[1];
      send.dispatching({ examStep: 'B', testno });
      const body = await inner.writeMultipart(path, members).catch((error: unknown) => {
        send.answerNotRead();
        throw error;
      });
      const logic = parseSaveLogic(body);
      if (testno && logic === 'UPLOAD_OK') send.answered(testno);
      else if (logic === null) send.answeredUnreadably();
      return body;
    },
  };
}

export function recordAssign(send: SendAttempt, paperNo: string, inner: MonthlyExamAssignTransport): MonthlyExamAssignTransport {
  return {
    requireFreshAuth: () => inner.requireFreshAuth(),
    readHangRoute: (path) => inner.readHangRoute(path),
    async writeHangGet(path) {
      send.dispatching({ testno: paperNo });
      const body = await inner.writeHangGet(path).catch((error: unknown) => {
        send.answerNotRead();
        throw error;
      });
      const answer = parseValidate(body);
      if (answer.kind === 'success') send.answered(paperNo);
      // An empty result names nobody: it says neither yes nor no.
      else if (answer.kind === 'unreadable' || answer.text.trim() === '') send.answeredUnreadably();
      return body;
    },
  };
}

// ---- the reads that settle an uncertain attempt ---------------------------------------------------------------------
// Each says only what it saw; whether "not there" may close the attempt is decided for all kinds in `verdictOf` (attempt-ledger.ts).

/** `AutoModify` of the recorded number: the form names a saved paper and leaves the name empty for a number that was only reserved. */
async function observePaper(client: AcademyHttpClient, attempt: AttemptRecord, plan: MonthlyExamSavePlan): Promise<Observation> {
  const paperNo = attempt.testno;
  if (!paperNo) return { seen: 'unclear', reason: 'paper_no_not_recorded' };
  const form = parseAutoModify(await client.readExamRoute(autoModifyPath('fa', paperNo)));
  if (!form || form.testno !== paperNo || form.testname === null) return { seen: 'unclear', reason: 'exam_readback_unverified' };
  if (form.testname.trim() === '') return { seen: 'not_found' };
  if (form.testname !== plan.testName) return { seen: 'unclear', reason: 'paper_name_differs' };
  const items = await client.readPaperExamList(paperNo).catch((error: unknown) => {
    if (unreadablePage(error) === 'paper_exam_list_empty') return [];
    throw error;
  });
  // The paper stands there by name and holds nothing: neither the saved paper nor "not there", so it frees no second save.
  if (items.length === 0) return { seen: 'unclear', reason: 'empty_shell', shown: [{ paperNo, itemCount: 0 }] };
  return items.length === plan.items.length ? { seen: 'found', serverKey: paperNo } : { seen: 'unclear', reason: 'paper_item_count_differs' };
}

async function observeAssign(client: AcademyHttpClient, plan: MonthlyExamAssignPlan, nowMs: number): Promise<Observation> {
  const change = {
    steps: 'C' as const,
    family: 'fa' as const,
    testName: plan.testName,
    testno: plan.paperNo,
    munhangCount: plan.munhangCount,
    targets: plan.targets,
    start: plan.start,
    end: plan.end,
    testingMinutes: plan.testingMinutes,
  };
  const answer = parseValidate(await client.readExamRoute(assignPath('fa', 'Validate', change, plan.paperNo, plan.munhangCount, nowMs)));
  if (answer.kind === 'success') return { seen: 'not_found' };
  if (answer.kind === 'unreadable') return { seen: 'unclear', reason: 'assign_validate_unreadable' };
  return validateNamesAll(answer.text, plan.targets) ? { seen: 'found', serverKey: plan.paperNo } : { seen: 'unclear', reason: 'exam_assigned_partly' };
}

const oneLine = (value: string): string => value.normalize('NFC').replace(/\s+/g, ' ').trim();
const MAX_POOL_CANDIDATES = 30;

/**
 * A pool whose number is not known is looked for in the branch's list, from the day before the send on: the pools with as many items are
 * read, and one with the same items in the same order is this one. It is not there only when no pool of those days leaves a doubt: a list not
 * read to that day, a pool of this size that could not be opened, these items under another title, or this title over other items settle nothing.
 */
async function observePool(client: AcademyHttpClient, attempt: AttemptRecord, input: ReusableTestPoolInput): Promise<Observation> {
  const sameItems = (items: readonly TestPoolItem[]): boolean =>
    items.length === input.rows.length &&
    items.every((item, i) => item.lectureKey === input.rows[i]!.lectureKey && item.outerLectureKey === input.rows[i]!.outerLectureKey && item.type === input.rows[i]!.variant);
  const known = attempt.paperKeys?.[0];
  if (known) return sameItems(await client.readTestPoolItems(known)) ? { seen: 'found', serverKey: known } : { seen: 'unclear', reason: 'pool_items_differ' };
  const since = addDays(attempt.day!, -1);
  const list = await walkTestPools(client, { since, maxPages: MAX_POOL_PAGES, serverWord: '' });
  const titled = (row: { title: string; subTitle: string | null }): boolean =>
    oneLine(row.title) === oneLine(input.title1) && oneLine(row.subTitle ?? '') === oneLine(input.title2);
  const candidates = [...list.seen.values()].filter((row) => row.madeOn >= since && (row.itemCount === input.rows.length || titled(row)));
  if (candidates.length > MAX_POOL_CANDIDATES) return { seen: 'unclear', reason: 'pool_candidates_too_many' };
  let doubt: string | null = null;
  for (const row of candidates) {
    let same: boolean;
    try {
      same = sameItems(await client.readTestPoolItems(row.poolNo));
    } catch (error) {
      const unreadable = unreadablePage(error);
      if (unreadable === null) throw error;
      doubt ??= unreadable;
      continue;
    }
    if (same && titled(row)) return { seen: 'found', serverKey: row.poolNo };
    if (same) doubt ??= 'pool_title_differs';
    else if (titled(row)) doubt ??= 'pool_items_differ';
  }
  if (doubt === null && !list.passedSince) doubt = 'pool_list_cut';
  return doubt === null ? { seen: 'not_found' } : { seen: 'unclear', reason: doubt };
}

/** A paper and a pool are the same whatever plan names them; an assignment is read only with the plan that made it. */
export const madeByAnotherPlan = (exam: ExamPlanLike, attempt: AttemptRecord): boolean =>
  exam.kind === 'assign' &&
  (attempt.reviewToken !== exam.plan.planSha256 || studentKeysOfTargets(attempt.targets ?? []).join() !== studentKeysOfTargets(exam.plan.targetStrings).join());

export function observeExam(client: AcademyHttpClient, exam: ExamPlanLike, attempt: AttemptRecord, nowMs: number): Promise<Observation> {
  if (exam.kind === 'save') return observePaper(client, attempt, exam.plan);
  if (exam.kind === 'pool') return observePool(client, attempt, exam.input);
  // Its period and pupils are not this plan's, so this plan's question says nothing about it; the plan that made it can ask.
  if (madeByAnotherPlan(exam, attempt)) return Promise.resolve({ seen: 'unread', reason: 'made_by_another_plan' });
  return observeAssign(client, exam.plan, nowMs);
}
