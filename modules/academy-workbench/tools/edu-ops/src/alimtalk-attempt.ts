import {
  ALIMTALK_LIST_PATH,
  buildSendStudyReportPagePath,
  noticesSinceSend,
  parseSendStudyReportAlimtalkPage,
  readAlimtalkListBackTo,
  ALIMTALK_LIST_MAX_REQUESTS,
  type AlimtalkLedgerFence,
  type AlimtalkListCut,
  type AlimtalkListRead,
  type AlimtalkPupil,
  type DailyReportAlimtalkTransport,
  type NoticeExplanation,
} from '../../../../../apps/academy/dc-gang-a/src/lms/dailyReportAlimtalkProtocol.ts';
import { SEND_LEDGER_TOOLS, canonicalJson, sha256Hex, type AttemptRecord } from '../../../../../apps/academy/dc-gang-a/src/lms/gatedWriteLedger.ts';
import { beginSend, confirmedSends, refusedPage, unreadablePage, type AttemptLedgerOptions, type Observation, type SendAttempt, type SendAttemptView } from './attempt-ledger.ts';
import { EXIT_UNAVAILABLE, EduOpsError, refuse, seoulDateString } from './types.ts';

/**
 * The notice to parents as a send attempt (specs/edu-ops/send-attempts.md R12): one report day, and the pupils it goes to. The live check
 * before a send reads what the LMS shows; a notice whose run died a moment ago may not be shown yet, and only this record knows of it.
 */
export const alimtalkScope = (reportDate: string) => ({ tool: SEND_LEDGER_TOOLS.alimtalk, scopeKey: `alimtalk:${reportDate}` });

export const alimtalkReconcileCommand = (reportDate: string): string => `edu-ops alimtalk reconcile --date ${reportDate}`;

/** Why the list was cut, in words, and whether that lasts: then no later read goes further. */
export const LIST_CUT: Readonly<Record<AlimtalkListCut, { why: string; lasts: boolean }>> = {
  page_failed: { why: 'a page of it failed', lasts: false },
  page_not_as_asked: { why: 'the LMS did not answer the month and pupil asked for', lasts: false },
  month_over_one_page: { why: 'a pupil has more notices in one month than a page of the LMS holds, and it does not turn the page', lasts: true },
  too_many_requests: { why: `it needs more than ${ALIMTALK_LIST_MAX_REQUESTS} pages, one for each pupil and month`, lasts: true },
  too_slow: { why: 'the LMS answers too slowly', lasts: false },
  pupil_name_unknown: { why: 'the send page does not name the pupil', lasts: false },
  name_listed_otherwise: { why: "it writes the pupil's name otherwise than the send page, so asking by that name misses notices", lasts: true },
  rows_moved: { why: 'its rows changed while it was read, twice', lasts: false },
};

/** What to do when the list does not settle an attempt because it was not read to its end: again later where that can help, and else the LMS. */
function unreadListNext(reportDate: string, { why, lasts }: { why: string; lasts: boolean }): string {
  return (
    `The list of notices could not be read back to the day of the send: ${why}. So nothing says whether the notice, or a second one, stands there by now. ` +
    (lasts ? 'Another run reads no further: look' : `Run the same command again later: ${alimtalkReconcileCommand(reportDate)}. When it says the same again, look`) +
    ' in the LMS with the teacher whether the notice went out. As long as the list is not read the attempt stays blocked: no abandonSha256 is printed, ' +
    '--abandon closes nothing, and edu-ops sends these pupils no further notice for this report day.'
  );
}

export interface AlimtalkAttemptFence extends AlimtalkLedgerFence {
  view(): SendAttemptView | null;
  /** The record of the notice, once it is begun: the wire of the command tells it the status of the POST. */
  current(): SendAttempt | null;
  /** Gives the lock of the record back; an uncertain attempt stays open. */
  end(): void;
}

export function createAttemptAlimtalkFence(opts: AttemptLedgerOptions, checked: readonly string[]): AlimtalkAttemptFence {
  let send: SendAttempt | null = null;
  return {
    async beginDispatch(ctx) {
      const targets = (ctx.targets ?? []).map(({ reportSeq, studentKey }) =>
        studentKey ? `${reportSeq}!${studentKey}` : refuse('parser_drift', 'alimtalk_target_page_unreadable', checked, 'The send page names no pupil for a report, so the send cannot be recorded. Nothing was sent.'),
      );
      targets.sort();
      send = beginSend(
        opts,
        {
          ...alimtalkScope(ctx.reportDate),
          day: ctx.reportDate,
          planSha256: ctx.planSha256,
          contentSha256: sha256Hex(canonicalJson({ reportDate: ctx.reportDate, targets, reserveDateTime: ctx.reserveDateTime })),
          targets,
          resend: ctx.resend,
          reserveDay: ctx.reserveDateTime.slice(0, 10) || null,
          priorKeys: (ctx.priorAlimKeys ?? []).map(String),
          namedByTeacher: (ctx.namedByTeacher ?? []).map(({ alimKey, at }) => ({ alimKey, at })),
        },
        {
          checked,
          reconcileCommand: () => alimtalkReconcileCommand(ctx.reportDate),
          // Another approval may send again (a resend); the live check has just decided that. One approval is one notice.
          onConfirmed: (attempt) =>
            attempt.reviewToken === ctx.planSha256
              ? { reasonCode: 'approval_already_used', nextAction: 'This approval already sent its notice; a resend needs a plan of its own with --allow-resend and the teacher\'s approval. Nothing was sent.' }
              : null,
        },
      );
      // The caller sends its one POST right after this returns.
      send.dispatching();
    },
    async acknowledged() {
      send?.answered(null);
    },
    async markUncertain({ reasonCode }) {
      if (reasonCode === 'alimtalk_response_unreadable') send?.answeredUnreadably();
      // `transport_uncertain` also covers an answer that came and was refused unread, such as a login page.
      else if (reasonCode === 'transport_uncertain') send?.answerNotRead();
    },
    async settleDispatch({ outcome, sentAlimKeys }) {
      if (outcome !== 'unverified') send?.confirm(sentAlimKeys.length ? String(sentAlimKeys[0]) : null, sentAlimKeys.map(String));
    },
    view: () => send?.view() ?? null,
    current: () => send,
    end: () => send?.end(),
  };
}

/** The notices that our confirmed sends made for reports of another day than this one, by key: a list row with such a key is not of this report. */
export function ourNoticesOfOtherDays(opts: AttemptLedgerOptions, reportDate: string): Map<string, NoticeExplanation> {
  return new Map(
    confirmedSends(opts, SEND_LEDGER_TOOLS.alimtalk)
      .filter((a) => a.day !== undefined && a.day !== reportDate)
      .flatMap((a) => (a.paperKeys ?? []).map((key) => [key, { by: 'our_send' as const, reportDate: a.day! }] as const)),
  );
}

/** The record's clock may run ahead of the server's: around midnight the server may still have dated the notice the day before. */
const CLOCK_MARGIN_MS = 10 * 60_000;

/** What the send page says of the recorded reports: a new key for each, or why not (null: it names every report, and no new key), and whom to look for in the list. */
type PageAnswer = { found: string[] } | { reason: string | null; pupils: AlimtalkPupil[] };
function answerOfPage(html: string, day: string, wanted: readonly AlimtalkPupil[], prior: readonly string[]): PageAnswer {
  const page = parseSendStudyReportAlimtalkPage(html);
  if (page.reportDate !== day) return { reason: 'alimtalk_page_date_differs', pupils: [...wanted] };
  const entries = wanted.flatMap((w) => page.allList.find((e) => e.report_seq === w.report_seq) ?? []);
  if (entries.length !== wanted.length || entries.some((e, i) => e.stu_pri_no !== wanted[i]!.stu_pri_no)) return { reason: 'alimtalk_target_not_on_page', pupils: [...wanted] };
  const sent = entries.map((e) => String(e.sent_alim_key)).filter((key) => key !== '0' && !prior.includes(key));
  return sent.length === entries.length ? { found: sent } : { reason: sent.length > 0 ? 'alimtalk_sent_partly' : null, pupils: entries };
}

/**
 * Reads the send page of exactly the recorded reports and the list of notices. A key that was not there before the send is the sent notice. It is
 * not there only when the page names every report with no key and the list, read back to the day of the send, shows no notice that may be it. A
 * list that was cut before that day decides nothing, and no word of the teacher closes the attempt on it either: it is `unread`.
 * A reserved notice stands in the month it is reserved for, so the reading begins at the month after the current one, or at that of the recorded
 * reservation when it is later; a record that does not say whether it was reserved gets the month after the current one as well.
 * The list gives the day a notice went out or is reserved for, never the day of its report, so every such notice of these pupils since the day of
 * the send is a doubt, except one that belongs to another confirmed send.
 *
 * A resend that the send page does not confirm is never read as lost, whatever the list shows: an older notice is there anyway, nothing on these
 * pages says whether a second one is on its way, and its approval passes the live check that would stop an ordinary second send. So the teacher's
 * word alone closes it, and that word must know the list: whatever the page says, the list is read, and the notices that are neither older than
 * the send nor another send's are shown, which binds them into the digest. While the list cannot be read, or is cut, there is no digest. A record that does
 * not say whether it was a resend counts as one, because the plan it names by digest cannot be asked.
 */
export async function observeAlimtalk(transport: DailyReportAlimtalkTransport, attempt: AttemptRecord, confirmed: readonly AttemptRecord[]): Promise<Observation> {
  const wanted = (attempt.targets ?? []).map((target): AlimtalkPupil => {
    const [reportSeq, studentKey] = target.split('!') as [string, string];
    return { report_seq: reportSeq, stu_pri_no: studentKey, student_name: null };
  });
  const seqs = wanted.map((w) => w.report_seq);
  const read = async (path: string): Promise<string> => {
    const { status, body } = await transport.get(path);
    if (status >= 200 && status < 300) return body;
    const reason = refusedPage(status);
    throw new EduOpsError(EXIT_UNAVAILABLE, reason ? 'parser_drift' : 'system_error', reason ?? 'source_unavailable', ['alimtalk reconcile'], 'The LMS did not give the page; run the same command again later. Nothing was changed.');
  };
  const prior = attempt.priorKeys ?? [];
  const resend = attempt.resend !== false || prior.length > 0;
  let answer: PageAnswer;
  try {
    answer = answerOfPage(await read(buildSendStudyReportPagePath({ allReportSeqList: seqs, targetReportSeqList: seqs, reportDate: attempt.day! })), attempt.day!, wanted, prior);
  } catch (error) {
    const unreadable = resend ? unreadablePage(error) : null;
    if (unreadable === null) throw error;
    answer = { reason: unreadable, pupils: wanted };
  }
  if ('found' in answer) return { seen: 'found', serverKey: answer.found[0]!, alsoKeys: answer.found };
  if (!resend && answer.reason !== null) return { seen: 'unclear', reason: answer.reason };
  const sendDay = seoulDateString(Date.parse(attempt.at) - CLOCK_MARGIN_MS);
  let list: AlimtalkListRead;
  try {
    list = await readAlimtalkListBackTo(transport, { firstHtml: await read(ALIMTALK_LIST_PATH), day: sendDay, reserveDay: attempt.reserveDay, pupils: answer.pupils });
  } catch (error) {
    const unreadable = resend ? unreadablePage(error) : null;
    if (unreadable === null) throw error;
    return { seen: 'unread', reason: unreadable, next: unreadListNext(attempt.day!, { why: 'the LMS refused it, or gave a page that is no list', lasts: false }) };
  }
  const notices = noticesSinceSend(answer.pupils, attempt.day!, list.rows, sendDay, [...prior, ...confirmed.flatMap((a) => a.paperKeys ?? [])]).map((row) => ({ ...row }));
  const shown = notices.length > 0 ? { shown: notices } : {};
  if (list.cut !== null) return { seen: 'unread', reason: 'alimtalk_list_cut', ...shown, next: unreadListNext(attempt.day!, LIST_CUT[list.cut]) };
  if (resend) return { seen: 'unclear', reason: answer.reason ?? 'alimtalk_resend_not_shown', ...shown };
  return notices.length > 0 ? { seen: 'unclear', reason: 'alimtalk_list_shows_a_notice', ...shown } : { seen: 'not_found' };
}
