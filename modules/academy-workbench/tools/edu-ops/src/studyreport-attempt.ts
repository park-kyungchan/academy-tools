import {
  DailyReportAlimtalkRefusal,
  parseSetDailyReportDataResponse,
  type DailyReportAlimtalkTransport,
  type DailyReportFormPayload,
} from '../../../../../apps/academy/dc-gang-a/src/lms/dailyReportAlimtalkProtocol.ts';
import { SEND_LEDGER_TOOLS, canonicalJson, sha256Hex } from '../../../../../apps/academy/dc-gang-a/src/lms/gatedWriteLedger.ts';
import { beginSend, type AttemptLedgerOptions, type SendAttempt } from './attempt-ledger.ts';

/** The target of a StudyReport send is the pupil and the day: the server keeps one report for them (specs/edu-ops/send-attempts.md R2). */
export const studyReportScope = (studentKey: string, day: string) => ({
  tool: SEND_LEDGER_TOOLS.studyReport,
  scopeKey: `studyreport:${studentKey}:${day}`,
});

export const studyReportReconcileCommand = (studentKey: string, day: string): string =>
  `edu-ops studyreport reconcile --date ${day} --student ${studentKey}`;

/**
 * Records the creation of a StudyReport before the first request. A confirmed attempt refuses only the approval it used: for another
 * plan the live row, which `studyreport save` reads first, decides.
 */
export function beginStudyReportSend(
  opts: AttemptLedgerOptions,
  form: DailyReportFormPayload,
  planSha256: string,
  checked: readonly string[],
): SendAttempt {
  return beginSend(
    opts,
    {
      ...studyReportScope(form.stu_pri_no, form.the_date),
      day: form.the_date,
      planSha256,
      contentSha256: sha256Hex(canonicalJson(form)),
      studentKey: form.stu_pri_no,
    },
    {
      checked,
      reconcileCommand: () => studyReportReconcileCommand(form.stu_pri_no, form.the_date),
      onConfirmed: (attempt) =>
        attempt.reviewToken === planSha256
          ? { reasonCode: 'approval_already_used', nextAction: `This approval already created the StudyReport (report_seq ${attempt.paperKeys?.[0] ?? 'unknown'}); go on with edu-ops alimtalk plan. Nothing was sent.` }
          : null,
    },
  );
}

/** Makes the record right before the one `SetDailyReportData` POST and keeps the report_seq the server answered. */
export function recordReportPost(send: SendAttempt, inner: DailyReportAlimtalkTransport): DailyReportAlimtalkTransport {
  return {
    requireFreshAuth: () => inner.requireFreshAuth(),
    get: (path) => inner.get(path),
    postJson: (path, body, headers) => inner.postJson(path, body, headers),
    async postForm(path, body, headers) {
      send.dispatching();
      let response;
      try {
        response = await inner.postForm(path, body, headers);
      } catch (error) {
        send.answerNotRead();
        throw error;
      }
      if (response.status >= 200 && response.status < 300) {
        try {
          send.answered(parseSetDailyReportDataResponse(response.body).report_seq);
        } catch (error) {
          // The caller judges the answer; the record only keeps whether it was one that says neither yes nor no.
          if (error instanceof DailyReportAlimtalkRefusal && error.code === 'daily_report_response_unreadable') send.answeredUnreadably();
        }
      }
      return response;
    },
  };
}
