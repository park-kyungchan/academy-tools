import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, resolve } from 'node:path';
import type { AcademyPrincipal } from '../../../../../apps/academy/dc-gang-a/src/lms/academyHttpClient.ts';
import { CISM_NARRATIVES, CISM_WIRE_SHA256, cismHash, cismWeek, type CismField, type CismReport } from '../../../../../apps/academy/dc-gang-a/src/lms/cismWeeklyProtocol.ts';
import { CLINIC_WIRE, wireSha256OfPage } from '../../../../../apps/academy/dc-gang-a/src/lms/clinicPaperWrite.ts';
import type { AlimtalkLedgerFence, DailyReportAlimtalkTransport, HttpResponseLike } from '../../../../../apps/academy/dc-gang-a/src/lms/dailyReportAlimtalkProtocol.ts';
import { emptyListPage, listAnswer, listPageEnd } from '../../../../../apps/academy/dc-gang-a/tests/alimtalkListPage.ts';
import { applyJournalHttpAction } from '../../../../../apps/academy/dc-gang-a/src/lms/lessonJournalHttp.ts';
import type { CismBackend } from '../src/cism.ts';
import type { CliRuntimeOverrides } from '../src/cli.ts';
import type { ClinicPaperBackend } from '../src/clinic-service.ts';
import { journalSessionOver, type DraftReaders, type JournalOpener, type JournalSourcePort } from '../src/dailyrecord-g3.ts';
import { IPP_GET_JOBS, IPP_GET_PRINTER_ATTRIBUTES, IPP_PRINT_JOB, TAG, parseIppResponse, type IppTransport } from '../src/print.ts';
import { BASE_TIME, DATE, REPORT_SEQ, STUDENT, readServer, worldOverrides, type KillPoint } from './send-attempts-world.ts';

/**
 * The other side of edu-ops for the recordings of modules/gang-a/contract/recordings: record, clinic, week, printer and message service.
 * As in send-attempts-world.ts the state is a file, so what a killed run did is still there for the next run. All values are invented.
 */
export type Where = 'before' | 'after';
export interface WorldOptions {
  /** Milliseconds after the base time. */
  at?: number;
  /** Dies as a run is killed: right before the one effect reaches the other side, or right after it did. */
  kill?: Where | KillPoint;
  /** The connection breaks: before the effect, or after it. The run lives and does not know. */
  lost?: Where;
  /** Only the n-th write (from 0) is hit by `kill` or `lost`; the ones before it go through. */
  hit?: number;
  /** The other side answers nothing at all. */
  down?: boolean;
  /** After `lost` nothing answers any more, so the run cannot read back either. */
  silent?: boolean;
  /** Another call of the host holds the account (record-driver.ts). */
  busy?: boolean;
  /** What stands there changed since the plan. */
  drift?: boolean;
  /** The other side says no. */
  refuse?: boolean;
}
export const WORLDS = ['lms', 'record', 'clinic', 'cism', 'print', 'message'] as const;
export type WorldName = (typeof WORLDS)[number];

interface State {
  requests: number;
  /** Every write that took effect, in order. */
  writes: string[];
  fields: Record<string, string>;
  week: Record<string, string>;
  jobs: { id: number; name: string; state: number; polls: number }[];
  sentKey: number;
}
const PRINCIPAL: AcademyPrincipal = { teacherLabel: 'Synthetic Teacher', teacherKey: '99001', collegeKey: '88001' };
const stateFile = (dir: string): string => join(dir, 'world.json');
export function readWorld(dir: string): State {
  if (existsSync(stateFile(dir))) return JSON.parse(readFileSync(stateFile(dir), 'utf8')) as State;
  return {
    requests: 0, writes: [], jobs: [], sentKey: 0, week: { i_2: 'Existing narrative text', think_note: '90' },
    fields: { progress: '', homework: '', lessonMemo: '', attendance: '', dailyTestAssessment: '-1', previousHomeworkAssessment: '-1' },
  };
}
export const writeWorld = (dir: string, s: State): void => writeFileSync(stateFile(dir), JSON.stringify(s));

async function die(): Promise<never> {
  process.kill(process.pid, 'SIGKILL');
  return new Promise<never>(() => {});
}

/** One write on the other side, with everything that can go wrong around it. */
async function write(dir: string, o: WorldOptions, name: string, apply: (s: State) => void): Promise<void> {
  const hit = o.hit === undefined || readWorld(dir).writes.length === o.hit;
  if (hit && o.kill === 'before') await die();
  const breaks = (): never => { if (o.silent) o.down = true; throw new Error('synthetic_transport_reset'); };
  if (hit && o.lost === 'before') breaks();
  const s = readWorld(dir);
  s.writes.push(name);
  apply(s);
  writeWorld(dir, s);
  if (hit && o.kill === 'after') await die();
  if (hit && o.lost === 'after') breaks();
}
const awake = (o: WorldOptions): void => {
  if (o.down) throw new Error('ECONNREFUSED');
};

// ---- Record -------------------------------------------------------------------------------------------------

const PREV = '2031-03-01';
const G512_COURSE = '(22개정) 초5-1 가우스 2권 v1';
const cache = { tier: 'tier1_watermark' as const, hit: false, source: 'lms_live' as const, lmsCalls: 1, latencyMs: 1 };
function recordReaders(dir: string, o: WorldOptions): DraftReaders {
  const read = <T>(data: () => T) => async () => { awake(o); return { data: data(), cache }; };
  const rows = () => {
    const f = readWorld(dir).fields;
    const row = (lessonDate: string, recordKey: string, fields: Record<string, string>) =>
      ({ lessonDate, recordStatus: 'observed', recordKey, courseKey: '5', fields: Object.entries(fields).map(([field, value]) => ({ field, value })) });
    return [
      row(PREV, '12', { attendance: 'Y', progress: '- Synthetic progress', homework: '- Synthetic homework', lessonMemo: '' }),
      row(DATE, '13', { attendance: f.attendance!, progress: f.progress!, homework: f.homework!, lessonMemo: f.lessonMemo! }),
    ];
  };
  return {
    readAssessments: read(() => ({ student: { studentKey: STUDENT.key }, results: [] })),
    readStudent: read(() => ({ courses: [{ course_name: G512_COURSE }] })),
    readDailyRecord: async (_rt: unknown, input: { dates?: string[] }) => { awake(o); return { data: { records: rows().filter((r) => (input.dates ?? []).includes(r.lessonDate)) }, cache }; },
    readPrestudy: read(() => ({ completed: [] })),
  } as unknown as DraftReaders;
}
function recordJournal(dir: string, o: WorldOptions): JournalOpener {
  const target = { studentName: STUDENT.name, date: DATE, groupId: '3', teacherKey: PRINCIPAL.teacherKey, studentKey: STUDENT.key, courseKey: '5', recordKey: '13', membershipKey: '8' };
  const state = () => {
    awake(o);
    const fields = { ...readWorld(dir).fields, ...(o.drift ? { progress: 'Changed by hand on the LMS' } : {}) };
    return { target, fields, previousRecordKey: '12', previousDate: PREV, wireDigest: 'a'.repeat(64) };
  };
  const row = (date: string) => {
    const f = readWorld(dir).fields;
    return date === DATE
      ? { ...target, fields: { progress: f.progress, homework: f.homework, lessonMemo: f.lessonMemo, attendance: f.attendance } }
      : { ...target, date, recordKey: '12', fields: { progress: '', homework: '', lessonMemo: '', attendance: 'Y' } };
  };
  const port = {
    authenticate: async () => awake(o),
    discoverDayRecordGroups: async () => ({ groups: [{ groupId: '3' }] }),
    execute: async (input: { date: string }) => ({ dayRecords: [row(input.date)] }),
    journalState: async () => state(),
    applyJournalAction: async (action: never, admission: object) =>
      applyJournalHttpAction(action, {
        ...admission, read: async () => state(),
        write: async (a: { field: string; after: string }) => write(dir, o, a.field, (s) => { s.fields[a.field] = a.after; }),
      } as never),
    close: () => {},
  } as unknown as JournalSourcePort;
  return (async (rt, _mode, fn) => ({ value: await fn(journalSessionOver(port, rt, async () => ({ studentKey: STUDENT.key, studentName: STUDENT.name }))), lmsCalls: 0 })) as JournalOpener;
}

// ---- Clinic -------------------------------------------------------------------------------------------------

const CLINIC_PAGE = '<html><script>function externOnCreateOneClinicPaper(a){return a;}</script></html>';
const BOOK_PAGE = '<html><script>function createBookIncorrectPapers(a){return a;}</script></html>';
const ITEMS_MADE = 5;
function clinicBackend(dir: string, o: WorldOptions): ClinicPaperBackend {
  return {
    async readClinicWirePage(path) {
      awake(o);
      if (o.drift) return CLINIC_PAGE.replace('return a;', 'return a+999;');
      return path === CLINIC_WIRE.clinic.page ? CLINIC_PAGE : BOOK_PAGE;
    },
    async postTestpageSelectEx(fields, onRawAnswer) {
      awake(o);
      const cond = (fields.condition ? JSON.parse(fields.condition) : {}) as Record<string, { create?: number } | undefined> & { pri_no?: number };
      if (fields.p_process === 'getWrongAnswerNoteResult') {
        const asked = JSON.parse(fields.answerNoteResult!) as { courseKeyList: string[]; userKeyList: string[] };
        return JSON.stringify({ result: 'ok', noteResultList: ['88101', '88102'].map((n, i) => ({
          testing_no: Number(n), pri_no: Number(asked.userKeyList[0]), cls_no: Number(asked.courseKeyList[0]), name: STUDENT.name, testing_name: `Synthetic Section ${i + 1} - ${STUDENT.name}`, apply_date: '2031-03-02',
        })) });
      }
      const kind = (['incorrect', 'similar', 'advance'] as const).find((k) => cond[k]?.create === 1);
      if (!kind) {
        // The answer is in the ledger and nobody has read the paper back: what a later plan or reconcile finds as persisted.
        if (o.kill === 'before_readback' && readWorld(dir).writes.length > 0) await die();
        return JSON.stringify({ result: 'OK', print_list: [{ paper_type: 'score', pri_no: Number(STUDENT.key), exam_list: [1, 2, 3, 4].map((n) => ({ exam_no: n, scoring_result: n <= (o.refuse ? 0 : 2) ? 'X' : 'O' })) }] });
      }
      await write(dir, o, kind, () => {});
      const text = JSON.stringify({ result: 'OK', print_list: [{
        paper_type: kind === 'incorrect' ? 'incorrect' : 'similar', stu_pri_no: Number(STUDENT.key), examset_title: 'Synthetic Clinic', exam_list: Array.from({ length: ITEMS_MADE }, (_, i) => ({ exam_no: i + 1, lecture_key: 40000 + i })),
      }] });
      const raw = new TextEncoder().encode(text);
      await onRawAnswer?.({ contentType: 'application/json', raw, sha256: createHash('sha256').update(raw).digest('hex') });
      return text;
    },
  };
}

// ---- Week ---------------------------------------------------------------------------------------------------

function weekReport(values: Record<string, string>, wireSha256: string): CismReport {
  const week = cismWeek(DATE);
  const field = (kind: CismField['kind'], label: string, value: string, source: CismField['source'], who: string | null): CismField =>
    ({ fieldRef: cismHash([kind, source]), kind, label, value, studentName: who, groupName: who === null && kind === 'narrative' ? null : 'Synthetic Class A', source });
  const pupil = (fieldName: string) => ({ fieldName, studentKey: STUDENT.key, membershipKey: '50001', groupKey: '30001' });
  const fields = [
    ...CISM_NARRATIVES.map((n) => field('narrative', n.toUpperCase(), values[n] ?? '', { fieldName: n }, null)),
    field('class_mode', 'Synthetic mood', values.class_mode ?? '0', pupil('class_mode'), null),
    field('think_note', 'Synthetic notes', values.think_note ?? '', pupil('think_note'), STUDENT.name),
    field('week_test', 'Synthetic week test', values.week_test ?? '', pupil('week_test'), STUDENT.name),
  ];
  return {
    date: DATE, periodStart: week.periodStart, periodEnd: week.periodEnd, weekLabel: 'Synthetic week', teacherLabel: PRINCIPAL.teacherLabel, teacherKey: PRINCIPAL.teacherKey, wireSha256,
    reportSha256: cismHash([week, PRINCIPAL.teacherKey, wireSha256, fields]), observedAt: new Date(BASE_TIME).toISOString(), fields, sourceMode: 'live_source', pdfGenerated: false,
  };
}
function cismBackend(dir: string, o: WorldOptions): CismBackend {
  const report = () => weekReport({ ...readWorld(dir).week, ...(o.drift ? { i_1: 'Changed by hand on the LMS' } : {}) }, CISM_WIRE_SHA256);
  return {
    async readCismReport() { awake(o); return report(); },
    async applyCismField(input, authorize, recordAck) {
      awake(o);
      if (!(await authorize())) throw new Error('cism_review_required');
      const name = report().fields.find((f) => f.fieldRef === input.fieldRef)!.source.fieldName;
      await write(dir, o, name, (s) => { s.week[name] = input.after; });
      await recordAck?.({ contentType: 'application/json', raw: new TextEncoder().encode('{"result":"OK"}'), sha256: 'c'.repeat(64) });
      return { status: 'persisted', fieldRef: input.fieldRef, report: report() };
    },
  };
}

// ---- Printer ------------------------------------------------------------------------------------------------

type Attr = { tag: number; name: string; value: string | number };
function ippAnswer(status: number, id: number, groups: { tag: number; attrs: Attr[] }[]): Uint8Array {
  const four = (n: number): number[] => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
  const out: number[] = [2, 0, status >> 8, status & 255, ...four(id)];
  for (const g of groups) {
    out.push(g.tag);
    for (const a of g.attrs) {
      const n = new TextEncoder().encode(a.name), v = typeof a.value === 'number' ? four(a.value) : [...new TextEncoder().encode(a.value)];
      out.push(a.tag, n.length >> 8, n.length & 255, ...n, v.length >> 8, v.length & 255, ...v);
    }
  }
  return new Uint8Array([...out, 3]);
}
function printer(dir: string, o: WorldOptions): IppTransport {
  const head = { tag: 1, attrs: [{ tag: TAG.charset, name: 'attributes-charset', value: 'utf-8' }] };
  const silent = (): never => { throw Object.assign(new Error('printer_unreachable'), { reasonCode: 'printer_unreachable' }); };
  return {
    async post(body) {
      if (o.down) silent();
      const req = parseIppResponse(body), s = readWorld(dir);
      if (req.status === IPP_GET_PRINTER_ATTRIBUTES) {
        return ippAnswer(0, req.requestId, [head, { tag: 4, attrs: [{ tag: TAG.enum, name: 'printer-state', value: 3 }, { tag: TAG.keyword, name: 'printer-state-reasons', value: 'none' }] }]);
      }
      const asked = req.groups.find((g) => g.tag === 1)?.attrs ?? {};
      if (req.status === IPP_GET_JOBS) {
        for (const j of s.jobs) if (j.state === 5 && ++j.polls >= 2) j.state = 9;
        writeWorld(dir, s);
        const completed = String(asked['which-jobs']?.[0] ?? 'not-completed') === 'completed';
        return ippAnswer(0, req.requestId, [head, ...s.jobs.filter((j) => j.state >= 7 === completed).map((j) => ({ tag: 2, attrs: [{ tag: TAG.integer, name: 'job-id', value: j.id }, { tag: TAG.enum, name: 'job-state', value: j.state }, { tag: TAG.name, name: 'job-name', value: j.name }] }))]);
      }
      if (req.status !== IPP_PRINT_JOB) return ippAnswer(0x0501, req.requestId, [head]);
      const id = 201 + s.jobs.length, name = String(asked['job-name']?.[0]);
      try { await write(dir, o, 'print', (w) => { w.jobs.push({ id, name, state: 5, polls: 0 }); }); } catch { silent(); }
      return ippAnswer(0, req.requestId, [head, { tag: 2, attrs: [{ tag: TAG.integer, name: 'job-id', value: id }, { tag: TAG.enum, name: 'job-state', value: 5 }] }]);
    },
  };
}
/** A PDF of drawn squares, `pages` of them, without a font. */
export function squaresPdf(path: string, pages: number): void {
  const objs: string[] = ['', '<< /Type /Catalog /Pages 2 0 R >>', ''], kids: string[] = [];
  for (let p = 0; p < pages; p++) {
    const no = 3 + p * 2, content = `0 0 1 rg ${10 + p * 5} 10 60 60 re f\n`;
    kids.push(`${no} 0 R`);
    objs[no] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 144 144] /Contents ${no + 1} 0 R >>`;
    objs[no + 1] = `<< /Length ${content.length} >>\nstream\n${content}endstream`;
  }
  objs[2] = `<< /Type /Pages /Count ${pages} /Kids [${kids.join(' ')}] >>`;
  let out = '%PDF-1.4\n';
  const at = objs.map((o, n) => { if (n === 0) return 0; const here = out.length; out += `${n} 0 obj\n${o}\nendobj\n`; return here; });
  const xref = out.length;
  out += `xref\n0 ${objs.length}\n0000000000 65535 f \n${at.slice(1).map((n) => `${String(n).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objs.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  writeFileSync(path, out);
}

// ---- Message ------------------------------------------------------------------------------------------------

const ALIM = 9101;
/**
 * The list as the live page gives it (specs/edu-ops/dailyrecord-alimtalk.md R5): the pupil by name alone, neither report nor its day, one month a
 * page. `whose` false: a row without a name, which nobody can tie to a pupil.
 */
function listHtml(sentKey: number, path: string, whose = true): string {
  const month = DATE.slice(0, 7);
  if (!sentKey) return listAnswer(path, emptyListPage(month));
  const row = `<tr><td>${sentKey}</td><td>${whose ? STUDENT.name : '-'}</td><td>0100000----</td><td>스터디 리포트</td><td>-</td><td>${DATE} 18:00</td><td>발송됨</td><td></td></tr>`;
  const head = ['no', '학생이름', '부모님 번호', '알림톡 종류', '예약', '발송시간', '상태', 'action'].map((h) => `<th>${h}</th>`).join('');
  return listAnswer(path, `<html><body><table><thead><tr>${head}</tr></thead><tbody>${row}</tbody></table>${listPageEnd(month)}</body></html>`);
}
function messageTransport(dir: string, o: WorldOptions): DailyReportAlimtalkTransport {
  return {
    async requireFreshAuth() { awake(o); },
    async get(path): Promise<HttpResponseLike> {
      awake(o);
      const { sentKey } = readWorld(dir);
      if (!path.startsWith('/alimtalk/send_studyreport_alimtalk.jsp')) return { status: 200, body: listHtml(sentKey, path) };
      const entry = { report_seq: REPORT_SEQ, stu_pri_no: STUDENT.key, student_name: STUDENT.name, sent_alim_key: sentKey, sent_is_reserve: 'N', sent_datetime: sentKey ? `${DATE} 18:00` : '' };
      return { status: 200, body: `<html><body><script>var schoolKey = "88001"; var sendUserKey = "99001"; var reportDate = "${DATE}"; var allList = ${JSON.stringify([entry])};</script></body></html>` };
    },
    async postForm() { return { status: 400, body: '' }; },
    async postJson(): Promise<HttpResponseLike> {
      if (o.refuse) return { status: 200, body: '{"result":"FAIL","fail_message":"synthetic_no"}' };
      await write(dir, o, 'message', (s) => { s.sentKey = ALIM; });
      return { status: 200, body: '{"result":"OK"}' };
    },
  };
}
const quiet: AlimtalkLedgerFence = { async beginDispatch() {}, async markUncertain() {}, async settleDispatch() {} };

// ---- All of it ----------------------------------------------------------------------------------------------

export function recordOverrides(world: WorldName, dir: string, o: WorldOptions): CliRuntimeOverrides {
  const at = BASE_TIME + (o.at ?? 0), sub = (name: string): string => { const d = join(dir, name); mkdirSync(d, { recursive: true, mode: 0o700 }); chmodSync(d, 0o700); return d; };
  const lms = worldOverrides(dir, { ...(o.kill && o.kill !== 'before' && o.kill !== 'after' ? { kill: o.kill } : {}), answerLost: o.lost === 'after', down: o.down }, at);
  const { transport } = lms;
  const base: CliRuntimeOverrides = { ...lms, transport: async (url, init) => ((init.method ?? 'GET') === 'GET' && /reqCmd=DailyReport&/.test(url) ? reportWindow() : transport!(url, init)) };
  switch (world) {
    case 'lms': return base;
    case 'record': return { ...base, dailyrecord: { readers: recordReaders(dir, o), journal: recordJournal(dir, o), ledgerPath: null, reprintRoot: null, ledgerRoot: sub('record-ledger'), legacyStore: null } };
    case 'clinic': return { ...base, clinic: { ledgerPath: join(dir, 'clinic.jsonl'), reprintRoot: join(dir, 'reprint'), evidenceRoot: join(dir, 'http-ack'), approvalsDir: join(dir, 'approvals'), backend: clinicBackend(dir, o), expectedWireHashes: { clinic: wireSha256OfPage('clinic', CLINIC_PAGE)!, bookIncorrect: wireSha256OfPage('book_incorrect', BOOK_PAGE)! } } };
    case 'cism': return { ...base, cism: { storeRoot: sub('cism-weekly'), backend: cismBackend(dir, o) } };
    case 'print': return { ...base, env: { EDU_OPS_PRINT_PRINTER_HOST: '192.0.2.99' }, print: { transport: printer(dir, o), sleep: async () => {}, envFilePath: null, usePdfEnvFile: false, busyBackoffMs: [1], pollIntervalMs: 1, pollTimeoutMs: 60_000 } };
    case 'message': return {
      ...base, alimtalkTransport: messageTransport(dir, o), alimtalkLedgerFence: quiet,
      transport: async (url, init) => {
        awake(o);
        if (!url.includes('AlimtalkList')) return base.transport!(url, init);
        return new Response(listHtml(readWorld(dir).sentKey, url, !o.drift), { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } });
      },
    };
  }
}

/** The window of the report that exists, as `studyreport view` reads it. */
function reportWindow(): Response {
  const hidden = { reqCmd: 'SetDailyReportData', tutor_pri_no: PRINCIPAL.teacherKey, the_date: DATE, report_seq: REPORT_SEQ, stu_pri_no: STUDENT.key, record_seq: '5501', cm_seq: '3101', clg_name_out: 'Synthetic Academy Branch' };
  const areas = { progress_class: '- Synthetic Book 1-1 completed', today_homework: '- Synthetic Book 1-2 p.10-12', word_delivere: '- Steady focus &amp; care today.' };
  const html = `<!doctype html><html><body><form id="dailyForm" name="dailyForm">${Object.entries(hidden).map(([n, v]) => `<input type="hidden" name="${n}" value="${v}" />`).join('')}${Object.entries(areas).map(([n, v]) => `<textarea name="${n}">${v}</textarea>`).join('')}` +
    '<input type="text" name="homework_rate" value="잘함" /><input type="text" name="daily_test" value="미실시" /><select name="total_eval"><option value="1">A+</option><option value="2" selected>A</option></select></form></body></html>';
  return new Response(html, { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } });
}

/** How often the one effect of a world really took place there. */
export function happened(world: WorldName, dir: string): number {
  return world === 'lms' ? Object.values(readServer(dir).sends).reduce((a, b) => a + b, 0) : readWorld(dir).writes.length;
}
export const UPLOADER = resolve(import.meta.dir, '../scripts/academy-gdrive-upload.ts');
