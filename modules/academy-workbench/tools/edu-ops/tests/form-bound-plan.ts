import { canonicalJson, sha256Hex } from '../../../../../apps/academy/dc-gang-a/src/lms/gatedWriteLedger.ts';
import type { AlimtalkDispatchPlan } from '../../../../../apps/academy/dc-gang-a/src/lms/dailyReportAlimtalkProtocol.ts';

/** Plan files with a StudyReport form, as the release of #372 wrote them. No code makes one any more, so the tests make them here. */
export interface FormBinding { formSha256: string; reportSeq: string; studentKey: string }
export type FormBoundPlan = AlimtalkDispatchPlan & { reportInput: unknown };

/** The digest of that release, which binds the form. `spec-notice-form.test.ts` holds it to digests that the release itself computed. */
export function digestWithForm(plan: AlimtalkDispatchPlan, reportInput: FormBinding): string {
  const { schoolKey, sendUserKey, reportDate, reserveDateTime, allowResend, targetReportSeqList, otherNotices, expiresAt } = plan;
  return sha256Hex(canonicalJson({
    protocol: 'studyreport_alimtalk_v4', reportInput, schoolKey, sendUserKey, reportDate, reserveDateTime, allowResend, targetReportSeqList,
    targetDataSha256: sha256Hex(canonicalJson(plan.sendPayload.targetData)), otherNotices, expiresAt,
  }));
}

/** The plan as that release would have written it for a form of its first target, digest included. */
export function boundToForm(plan: AlimtalkDispatchPlan): FormBoundPlan {
  const target = plan.targetSummary[0]!;
  const reportInput = { formSha256: 'ab'.repeat(32), reportSeq: target.reportSeq, studentKey: target.studentKey! };
  return { ...plan, reportInput, planSha256: digestWithForm(plan, reportInput) };
}

/** [what the file is, the file, the digest that is approved]: every way in which a plan can carry the member. */
export function plansThatCarryAForm(plan: AlimtalkDispatchPlan): [string, FormBoundPlan, string][] {
  const old = boundToForm(plan);
  const changed = { ...old, reportInput: { ...(old.reportInput as FormBinding), formSha256: '0'.repeat(64) } };
  return [
    ['a plan of the release before, its digest right', old, old.planSha256],
    ['its binding changed by hand', changed, old.planSha256],
    ['a binding added by hand to a plan without one', { ...plan, reportInput: old.reportInput }, plan.planSha256],
    ['the member added as null', { ...plan, reportInput: null }, plan.planSha256],
    ['the member added empty', { ...plan, reportInput: {} }, plan.planSha256],
  ];
}
