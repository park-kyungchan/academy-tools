import { listAnswer, listPageEnd } from '../../../../../apps/academy/dc-gang-a/tests/alimtalkListPage.ts';
import { Database } from 'bun:sqlite';
import { afterEach, describe, expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { existsSync, lstatSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type {
  AcademyCredential,
  AcademyPrincipal,
  SourceTransport,
} from '../../../../../apps/academy/dc-gang-a/src/lms/academyHttpClient.ts';
import {
  CISM_NARRATIVES,
  cismWeek,
} from '../../../../../apps/academy/dc-gang-a/src/lms/cismWeeklyProtocol.ts';
import { INVENTED_PAGE_PINS, cismProgram } from '../../../../../apps/academy/dc-gang-a/tests/lms/inventedPagePrograms.ts';
import {
  AcademyReadCache,
  TIER2_FRESH_FOR_S,
  writeSpoolPartitionAtomic,
} from '../src/cache.ts';
import type {
  DailyReportAlimtalkTransport,
  HttpResponseLike,
} from '../../../../../apps/academy/dc-gang-a/src/lms/dailyReportAlimtalkProtocol.ts';
import { runCli, type CliRuntimeOverrides } from '../src/cli.ts';
import { computeItemCardPreviews, computeItemCardUrl } from '../src/item-bank.ts';
import {
  CANONICAL_LOCK_PATH,
  LOCK_CONFLICT_EXIT_CODE,
  OWNER_UID,
  buildIsolatedLaunchPlan,
  consumeCredentialFromEnv,
  runIsolatedWorker,
} from '../src/runner.ts';
import {
  EXIT_OK,
  EXIT_REFUSED,
  EXIT_UNAVAILABLE,
  assertNoDriveOperationalRead,
  assertNoTestpageCreateFlags,
  guardReadOnlyRequest,
  inUnit,
  toRefusal,
  unitOfTitle,
} from '../src/types.ts';

// Strictly invented synthetic test identities (zero real student PII, zero real credentials).
const PRINCIPAL: AcademyPrincipal = {
  teacherLabel: 'Synthetic Teacher',
  teacherKey: '99001',
  collegeKey: '88001',
};

function syntheticCredential(): AcademyCredential {
  return {
    username: 'synthetic-teacher',
    password: ['syn', 'pw'].join('-'),
  };
}

const LOGIN_HTML =
  '<form id="loginForm" name="loginForm" method="post">' +
  '<input name="p_process"><input name="p_prino"><input name="p_groupno">' +
  '<input name="userpwd"><input name="userid"><input name="cf_pc"><input name="cf_user">' +
  '<input name="autoLoginCheck"><input name="autoLoginKey"></form>' +
  '<script>document.loginForm.action = "/servlet/controller.login.LoginServlet"; document.loginForm.p_process.value = "c_login";</script>';

const PRINCIPAL_HTML =
  '<a href="/logout">Synthetic Teacher- [로그아웃]</a>' +
  '<form name="userForm"><input name="pri_no" value="99001"></form>' +
  '<form name="form1"><input name="g_pri_no" value="99001"><input name="g_clg_no" value="88001"><input name="g_mem_type" value="teacher"></form>';

const TEST_POOL_SELECTOR_HTML =
  '<html><body>' +
  '<input name="category_iden" value="1">' +
  '<input name="make_school_key" value="88001">' +
  '<input name="test_type" value="0">' +
  '<script>' +
  'var make_school_key = "88001"; var category_iden = "1"; var categ_type = "1";' +
  '$("#dbExamListGrid").jqGrid({rowNum:50,jsonReader:{root:"rows"}});' +
  'var g_examtype_filter="all"; var searchConditionDifficulty=0; var searchConditionBehAreaNo=0;' +
  'url="/servlet/controller.common.TestPageShowExServlet?p_process=GetTypeTotal&category_iden="+c+"&cl1="+a+"&cl2="+b+"&cl3="+c+"&cl4="+d+"&make_school_key="+s;' +
  'url="/servlet/controller.common.TestPageShowExServlet?p_process=GetExamList&category_iden="+c+"&make_school_key="+s+"&cl1="+a+"&cl2="+b+"&cl3="+c+"&cl4="+d+"&exam_type="+e+"&difficulty="+f+"&pat_no="+p+"&beh_no="+h;' +
  '</script></body></html>';

interface RecordedRequest {
  method: string;
  path: string;
  search: string;
  body: string;
}

/** One row of the Alimtalk list page: `key` null as the LMS gives a delivered row, `name` null for an empty name cell. */
interface FakeDispatch { key: string | null; day: string; name?: string | null; reserved?: boolean }

function createFakeLmsTransport(options?: {
  onAssessmentQuery?: (params: URLSearchParams) => Array<Record<string, unknown>>;
  colleagueDayRecordDenied?: boolean;
  /** report_seq of the row's onDailyReport control; '0' = StudyReport not created yet. */
  dayRecordReportSeq?: string;
  /** The rows of the book's wrong-answer list (getWrongAnswerNoteResult); default one section. */
  wrongNoteRows?: Array<Record<string, unknown>>;
  /** The rows of the Alimtalk list page, read at each request; default one dispatch of 2026-10-15. */
  alimtalkRows?: () => FakeDispatch[];
  /** The students of getStudentList; default Student Alpha alone. */
  roster?: () => Array<{ user_key: string; user_name: string }>;
}) {
  const requests: RecordedRequest[] = [];
  const syntheticCookie = ['JSESSIONID', 'syn-session-cookie'].join('=') + '; Path=/';

  const transport: SourceTransport = async (url, init) => {
    const parsed = new URL(url);
    const method = (init.method ?? 'GET').toUpperCase();
    const body = typeof init.body === 'string' ? init.body : '';
    requests.push({ method, path: parsed.pathname, search: parsed.search, body });

    // Login handshake
    if (parsed.pathname === '/c_login.jsp' || parsed.pathname === '/') {
      return new Response(LOGIN_HTML, {
        status: 200,
        headers: { 'Content-Type': 'text/html; charset=utf-8', 'Set-Cookie': syntheticCookie },
      });
    }
    if (parsed.pathname === '/servlet/controller.login.LoginServlet') {
      return new Response(PRINCIPAL_HTML, {
        status: 200,
        headers: { 'Content-Type': 'text/html; charset=utf-8', 'Set-Cookie': syntheticCookie },
      });
    }
    if (parsed.pathname === '/common/main.jsp' || parsed.pathname.includes('MainFrame')) {
      return new Response(PRINCIPAL_HTML, {
        status: 200,
        headers: { 'Content-Type': 'text/html; charset=utf-8' },
      });
    }

    // Test-pool / item-bank routes
    if (parsed.pathname === '/common/testpage/testpage_select_hwp.jsp') {
      return new Response(TEST_POOL_SELECTOR_HTML, {
        status: 200,
        headers: { 'Content-Type': 'text/html; charset=utf-8' },
      });
    }
    if (parsed.pathname === '/servlet/controller.common.TestPageShowServlet') {
      if (parsed.searchParams.get('p_process') === 'CategoryList') {
        const cl1 = Number(parsed.searchParams.get('cl1') ?? '0');
        return Response.json([
          { key: '101', title: 'Synthetic Unit 1', cl1, cl2: 10, cl3: 0, cl4: 0, isFolder: true, isLazy: true },
          { key: '102', title: 'Synthetic Unit 2', cl1, cl2: 11, cl3: 0, cl4: 0, isFolder: true, isLazy: true },
        ]);
      }
    }
    if (parsed.pathname === '/servlet/controller.common.TestPageShowExServlet') {
      const proc = parsed.searchParams.get('p_process');
      if (proc === 'GetTypeTotal') {
        const framed =
          '<html><body>##START_DATA##' +
          JSON.stringify({
            result: 'OK',
            pat_list: [
              { pat_no: 23, pat_name: 'Pattern Alpha', cnt: 12 },
              { pat_no: 24, pat_name: 'Pattern Beta', cnt: 8 },
            ],
          }) +
          '##END_DATA##</body></html>';
        return new Response(framed, {
          status: 200,
          headers: { 'Content-Type': 'text/html; charset=utf-8' },
        });
      }
      if (proc === 'GetExamList') {
        return Response.json({
          page: Number(parsed.searchParams.get('page') ?? '1'),
          total: 1,
          records: 2,
          rows: [
            {
              lecture_key: 1234567,
              outer_lecture_key: 'OUT-1',
              pat_no: 23,
              pat_name: 'Pattern Alpha',
              unit_name: 'Synthetic Unit 1',
              difficulty: '3',
              answer: '4',
              use_cnt: 5,
              obj_option: 'Y',
              sbj_option: 'N',
              des_option: 'D',
            },
            {
              lecture_key: 1234568,
              outer_lecture_key: 'OUT-2',
              pat_no: 23,
              pat_name: 'Pattern Alpha',
              unit_name: 'Synthetic Unit 1',
              difficulty: '5',
              answer: '2',
              use_cnt: 2,
              obj_option: 'Y',
              sbj_option: 'N',
              des_option: 'N',
            },
          ],
        });
      }
      if (proc === 'GetLectureList') {
        return Response.json({
          result: 'OK',
          rows: [
            {
              id: 1234567,
              lecture_key: 1234567,
              outer_lecture_key: 9234567,
              answer: '4',
              unit_name: 'Synthetic Unit 1',
              pat_name: 'Pattern Alpha',
              difficulty: 3,
              play_seconds: 120,
              obj_option: 'Y',
              des_option: 'D',
            },
          ],
        });
      }
    }

    // Direct JSON servlets
    const form = new URLSearchParams(body);
    const reqCmd = form.get('reqCmd') ?? parsed.searchParams.get('reqCmd');
    const pProcess = form.get('p_process') ?? parsed.searchParams.get('p_process');

    if (parsed.pathname === '/servlet/controller.common.ObjectSelectServlet' && reqCmd === 'getStudentList') {
      return Response.json({ result: 'OK', student_list: [{ pri_no: '77009', student_name: 'Student Gamma' }] });
    }
    if (parsed.pathname === '/servlet/controller.first.RegAppCommandServlet') {
      if (reqCmd === 'getStudentList') {
        return Response.json({
          result: 'OK',
          student_list: (options?.roster?.() ?? [{ user_key: '77001', user_name: 'Student Alpha' }]).map((r) => ({
            ...r,
            grade_name: 'M1',
            user_jumin: '000000-0000000',
          })),
        });
      }
      if (reqCmd === 'getUserWorkBookList') {
        return Response.json({
          result: 'OK',
          workbook_list: [{ book_code: '501', book_name: 'Synthetic Math 1' }],
        });
      }
      if (reqCmd === 'getStudentExamResult') {
        const defaultRows = [
          {
            ass_no: '1001',
            test_gubun: '1161',
            p_no: '4001',
            testing_no: '6001',
            testing_name: 'Synthetic Monthly Exam 1',
            apply_date: '2026-10-10',
            score: 85,
            o_questions: 17,
            questions: 20,
            wrong_ordinals: '3, 12, 19',
          },
        ];
        const rows = options?.onAssessmentQuery ? options.onAssessmentQuery(form) : defaultRows;
        return Response.json({ result: 'OK', exam_result_list: rows });
      }
      if (reqCmd === 'appTestingList') {
        return Response.json({
          result: 'OK',
          data: {
            testing_list: [
              {
                ass_no: '1005',
                ass_name: 'DailyTest',
                p_no: '4002',
                testing_no: '6002',
                testing_name: '4-5 Daily Test',
                date: '2026-10-12',
                score: 90,
                o_questions: 9,
                questions: 10,
              },
            ],
          },
        });
      }
      if (reqCmd === 'appTestingAnswerInfo') {
        return Response.json({ result: 'OK', answers: [{ ordinal: 1, scoring: 'O' }] });
      }
      if (reqCmd === 'actExamofScoreList') {
        return Response.json({ result: 'OK', score_list: [{ ordinal: 1, point: 5 }] });
      }
    }

    if (parsed.pathname === '/servlet/controller.coursemanage.CourseDManageServlet') {
      if (reqCmd === 'GetTodayClassStudentList') {
        return Response.json({
          result: 'OK',
          total_today_student_list: [
            {
              group_name: 'Group A',
              today_class_student_list: [{ student_pri_no: '77001', user_name: 'Student Alpha' }],
            },
          ],
        });
      }
      if (reqCmd === 'GetMyCourseList') {
        return Response.json({
          result: 'OK',
          data: {
            teacher_list: [{ teacher_pri_no: '99001', teacher_name: 'Synthetic Teacher' }],
            course_list: [
              {
                course_key: '3001',
                user_course_key: '3101',
                course_name: 'Synthetic Math 1',
                book_no: '501',
                teacher_pri_no: '99001',
              },
            ],
          },
        });
      }
      if (reqCmd === 'GetStudentClassStatusList') {
        return Response.json({ result: 'OK', student_class_status_list: [{ status: 'active' }] });
      }
      if (reqCmd === 'GetMyPreStudyList') {
        return Response.json({
          result: 'OK',
          data: {
            prestudy_list: [
              {
                prestudy_key: '81001',
                analysis_key: '91001',
                status: 'completed',
                encoding_result: 'EXPIRED',
                score: 88,
                reg_date: '2026-10-15',
                file_path: '/internal/video/secret.mp4',
              },
            ],
          },
        });
      }
      if (reqCmd === 'GetUnPreStudyListInfo') {
        return Response.json({ result: 'OK', data: { unprestudy_list_info: [] } });
      }
      if (reqCmd === 'GetCtPreStudyListInfo') {
        return Response.json({
          result: 'OK',
          data: {
            ctprestudy_list_info: [{ prestudy_key: '81001', name: 'Student Alpha', score: 88 }],
          },
        });
      }
      if (reqCmd === 'GetPreStudyInfo') {
        return Response.json({
          result: 'OK',
          data: {
            prestudy_key: '81001',
            analysis_key: '91001',
            encoding_result: 'EXPIRED',
            use_prestudy_ai_report: 'Y',
            score: 88,
          },
        });
      }
    }

    if (parsed.pathname === '/app-ui/solution_common/prestudy/prestudy_ai_report.jsp') {
      return new Response(
        '<html><body><div class="max-w-5xl rounded-2xl"><h1>Concept Summary</h1><h2>Unit 1</h2><p>Synthetic AI analysis</p></div><script>const scores = [88, 92];</script></body></html>',
        { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } },
      );
    }

    if (parsed.pathname === '/servlet/controller.coursemanage.CourseManageServlet') {
      if (reqCmd === 'StudyCourse') {
        return new Response(PRINCIPAL_HTML, {
          status: 200,
          headers: { 'Content-Type': 'text/html; charset=utf-8' },
        });
      }
      if (reqCmd === 'TeacherPrestudySummary') {
        return new Response(
          '<html><body><table><tr><th>학생</th><th>단원명</th><th>날짜</th><th>Ai총점</th><th>별점</th></tr>' +
            '<tr><td>Student Alpha</td><td>Unit 1</td><td>2026-10-15</td><td>88</td><td>4</td></tr></table></body></html>',
          { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } },
        );
      }
      if (reqCmd === 'GaStudyAnswer') {
        return new Response(
          '<html><body><div class="tab tab-on">중등부</div><table>' +
            '<tr><td>Synthetic Math 1 Sample</td><td><button onclick="fullUrlDownloadFile(\'https://storage.studyq.net/data/answer/mi/book/math1_sample_v1.pdf\')">Sample</button></td></tr>' +
            '<tr><td>Synthetic Math 1 Answer</td><td><button onclick="fullUrlDownloadFile(\'https://storage.studyq.net/data/answer/mi/book/math1_answer_v1.pdf\')">Answer</button></td></tr>' +
            '</table></body></html>',
          { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } },
        );
      }
    }

    if (parsed.pathname === '/servlet/controller.common.ReportViewServlet' && pProcess === 'GaReportView') {
      return new Response('<body>SERVER_RET = OK<BR>' + JSON.stringify({ block1: [{ '1': 'Synthetic unit summary', '2': '2031.01.01', '3': 'Student Alpha' }], block2: [{ '1': '1' }] }) + '<END_DATA></body>', {
        status: 200,
        headers: { 'Content-Type': 'text/html; charset=utf-8' },
      });
    }
    if (parsed.pathname === '/servlet/controller.common.TestpageSelectExServlet') {
      if (pProcess === 'getStudyResultSingleTestingSingleUser' && JSON.parse(form.get('condition') ?? '{}').report?.create === 1) {
        // The vendor's report request: one item of keys (synthetic class key 4401).
        return Response.json({ result: 'OK', print_list: [{ cls_no: 4401, report_type: 16, testing_no: '6101', paper_type: 'report', pri_no: '77001' }] });
      }
      if (pProcess === 'getWrongAnswerNoteResult') {
        // The live contract: `answerNoteResult` with string-key lists answers `ok`; a `condition`
        // object or number lists answer `fail` (design academy-mcp-v3-optimize, P1-1).
        let note: Record<string, unknown> | null = null;
        try {
          note = JSON.parse(form.get('answerNoteResult') ?? 'null');
        } catch {
          note = null;
        }
        const lists = note ? [note.courseKeyList, note.bookNoList, note.userKeyList] : [];
        const stringLists =
          lists.length === 3 &&
          lists.every((l) => Array.isArray(l) && l.length === 1 && typeof l[0] === 'string');
        if (!stringLists) return Response.json({ result: 'fail' });
        return Response.json({
          result: 'ok',
          noteResultList: options?.wrongNoteRows ?? [
            {
              pri_no: 77001,
              cls_no: 0,
              p_no: 4001,
              testing_no: 6101,
              testing_name: '[필수예제] 4-5 Synthetic Section',
              apply_date: '2026-10-12',
            },
          ],
        });
      }
      if (pProcess === 'getStudyResultSingleTestingSingleUser') {
        let cond: Record<string, unknown> = {};
        try {
          cond = JSON.parse(form.get('condition') ?? '{}');
        } catch {
          cond = {};
        }
        const scoreView =
          typeof cond.testing_no === 'number' &&
          typeof cond.pri_no === 'number' &&
          (cond.score as Record<string, unknown> | undefined)?.create === 1;
        if (!scoreView) return Response.json({ result: 'fail' });
        return Response.json({
          result: 'ok',
          print_list: [
            {
              sub_title: '[필수예제] 4-5 Synthetic Section',
              exam_list: [
                { exam_no: 1, scoring_result: 'O' },
                { exam_no: 2, scoring_result: 'X' },
                { exam_no: 3, scoring_result: 'O' },
              ],
            },
          ],
        });
      }
      if (pProcess === 'getTestExamList') {
        return Response.json({
          result: 'OK',
          examset_title: 'Synthetic Monthly Paper',
          exam_list: [
            { exam_no: 1, lecture_key: '1234567', sel_type: 'obj' },
            { exam_no: 2, lecture_key: '1234568', sel_type: 'sbj' },
          ],
        });
      }
    }

    if (parsed.pathname === '/servlet/controller.cct.tutor.DayRecordServlet') {
      const ymd = form.get('std_ymd') ?? '20261015';
      const iso = `${ymd.slice(0, 4)}-${ymd.slice(4, 6)}-${ymd.slice(6, 8)}`;
      const reqTeacher = form.get('teacher_pri_no') ?? '99001';
      if (options?.colleagueDayRecordDenied && reqTeacher !== '99001') {
        return new Response(
          `<html><body><input name="std_date" value="${iso}"><input name="teacher_pri_no" value="99001">권한이 없습니다</body></html>`,
          { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } },
        );
      }
      return new Response(
        `<html><body>
          <input name="std_date" value="${iso}">
          <input name="teacher_pri_no" value="${reqTeacher}">
          <table>
            <tr id="tr_77001_3101">
              <td><a onclick="onOpenDaysMain('77001')">Student Alpha</a></td>
              <td><select name="attn_cd" onchange="onAttn(0,'3001','77001','5501','3101')"><option value="1" selected>출석</option></select></td>
              <td><textarea onfocusout="onFoPrg(0,'3001','77001','5501','3101')">Unit 4-5 completed</textarea></td>
              <td><textarea onfocusout="onFoHw(0,'3001','77001','5501','3101')">Workbook p.12-15</textarea></td>
              <td><textarea onfocusout="onFoMm(0,'3001','77001','5501','3101')">Good pace</textarea></td>
              <td><button onclick="setDailyTest('5501','3101',1)">상</button></td>
              <td><table><tr><td><a onclick="openHomeWorkRate('5500','3101',1)">90%</a></td></tr></table></td>
              <td><img src="/image/cct/sr-sr-full.png" onclick="javascript:onDailyReport(${options?.dayRecordReportSeq ?? '6601'},77001,5501,3101);" /></td>
            </tr>
          </table>
        </body></html>`,
        { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } },
      );
    }

    if (parsed.pathname === '/servlet/controller.cct.common.CourseCommonServlet') {
      if (reqCmd === 'CismChartMain') {
        const d = parsed.searchParams.get('the_date') ?? '2026-10-15';
        const tk = parsed.searchParams.get('tutor_pri_no') ?? '99001';
        const period = cismWeek(d);
        const a = new Date(period.periodStart + 'T00:00:00Z');
        const b = new Date(period.periodEnd + 'T00:00:00Z');
        const html =
          `<h1>주간 교무회의 CISM 작성</h1>` +
          `<form id="theDateForm"><input name="reqCmd" value="CismChartMain"><input id="the_date" value="${d}">` +
          `<input id="tutor_pri_no" value="${tk}"><input id="teacher_name" value="Synthetic Colleague">` +
          `<label>2026-42 주차 (${a.getUTCMonth() + 1}월${a.getUTCDate()}일~${b.getUTCMonth() + 1}월${b.getUTCDate()}일)</label></form>` +
          `<label id="grp_name_0">Synthetic Group</label>` +
          `<select id="class_mode_0" onchange="setCismData('class_mode',0,77001,3101,10);"><option value="0">-선택-</option><option value="3">상</option><option value="2">중</option><option value="1">하</option></select>` +
          `<table><tr><td>Student Alpha</td><td><input id="think_note_0" onfocusout="setCismData('think_note',0,77001,3101,10);" value=""></td><td><input id="week_test_0" onfocusout="setCismData('week_test',0,77001,3101,10);" value=""></td></tr></table>` +
          CISM_NARRATIVES.map(
            (n) =>
              `<label>${n}</label><textarea name="${n}" id="${n}" onfocusout="javascript:onTextareaFocusOut(this,'${n}');">${n === 'i_1' ? 'Synthetic narrative' : ''}</textarea>`,
          ).join('') +
          `<script>${cismProgram}</script>`;
        return new Response(html, { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } });
      }
    }

    if (parsed.pathname === '/servlet/controller.cct.tutor.AttendanceServlet') {
      return new Response(
        '<html><body>' +
          '<form id="form1"><input name="tutor_pri_no" value="99001"><input name="ym" value="202610">' +
          '<select name="grp_seq"><option value="10" selected>Group A</option></select>' +
          '<select name="stu_obj"><option value="77001">Student Alpha</option></select></form>' +
          '<table class="content-table thin"><tr><th>수업일</th><th>과정명</th><th>수업형태</th><th>출결사항</th><th>메모</th></tr>' +
          '<tr><td>2026-10-15</td><td>Synthetic Math 1</td><td>정규</td><td>출석</td><td>OK</td></tr></table>' +
          '</body></html>',
        { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } },
      );
    }

    if (parsed.pathname === '/servlet/controller.appui.alimtalk.AlimtalkServlet') {
      return new Response(
        '<html><body><table>' +
          '<tr><th>No</th><th>Student</th><th>Template</th><th>Status</th><th>Sender</th></tr>' +
          (options?.alimtalkRows?.() ?? [{ key: '500001', day: '2026-10-15' }])
            .map(
              (r) =>
                `<tr${r.key === null ? '' : ` data-alim-key="${r.key}"`}><td>${r.day} 18:00</td><td>${r.name === undefined ? 'Student Alpha' : (r.name ?? '')}</td><td>StudyReport</td><td>${r.reserved ? '예약' : '발송완료'}</td><td>Synthetic Teacher</td></tr>`,
            )
            .join('') +
          '</table></body></html>',
        { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } },
      );
    }

    return new Response(`Unhandled fake LMS route: ${method} ${parsed.pathname}${parsed.search}`, {
      status: 404,
    });
  };

  return { transport, requests };
}

const tempDirs: string[] = [];
function makeTempStore(): string {
  const dir = mkdtempSync(join(tmpdir(), 'edu-ops-test-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

describe('edu-ops Wave 1 CLI & 3-Tier academy_read@3 Cache', () => {
  test('edu_ops_r1_cli_contract_and_exit_codes: --help, --version, doctor, fail-closed unknown flags/commands', async () => {
    const storeDir = makeTempStore();
    const lockPath = join(storeDir, 'account.lock');
    writeFileSync(lockPath, '');

    // --help
    const helpRes = await runCli(['--help']);
    expect(helpRes.exitCode).toBe(EXIT_OK);
    expect(helpRes.stdout).toContain('edu-ops v');
    expect(helpRes.stdout).toContain('item-bank');

    // --version
    const verRes = await runCli(['--version']);
    expect(verRes.exitCode).toBe(EXIT_OK);
    const verJson = JSON.parse(verRes.stdout);
    expect(verJson.ok).toBe(true);
    expect(verJson.data.academyReadSchemaVersion).toBe(3);

    // doctor
    const docRes = await runCli(['doctor', '--store-dir', storeDir], { lockPath });
    expect(docRes.exitCode).toBe(EXIT_OK);
    const docJson = JSON.parse(docRes.stdout);
    expect(docJson.ok).toBe(true);
    expect(docJson.cache.lmsCalls).toBe(0);
    expect(docJson.data.isolation.ownerUid).toBe(OWNER_UID);
    expect(docJson.data.isolation.lockExists).toBe(true);
    expect(docJson.data.store.sqliteExists).toBe(true);
    expect(Array.isArray(docJson.data.sqlCacheTierHealth)).toBe(true);
    // doctor names the installed release it runs; a test run is no release.
    expect(docJson.data.release).toMatchObject({ release: null, sourceCommit: null });

    // Strict fail-closed on unknown flag -> exit 2
    const badFlag = await runCli(['doctor', '--totally-unknown-flag', '--store-dir', storeDir]);
    expect(badFlag.exitCode).toBe(EXIT_REFUSED);
    const badFlagJson = JSON.parse(badFlag.stdout);
    expect(badFlagJson.ok).toBe(false);
    expect(badFlagJson.reasonCode).toBe('unknown_flag');

    // Strict fail-closed on unknown command -> exit 2
    const badCmd = await runCli(['nonexistent-cmd', '--store-dir', storeDir]);
    expect(badCmd.exitCode).toBe(EXIT_REFUSED);
    expect(JSON.parse(badCmd.stdout).reasonCode).toBe('unknown_command');

    // Strict fail-closed on unexpected positional args -> exit 2
    const extraPos = await runCli(['doctor', 'extra-arg', '--store-dir', storeDir]);
    expect(extraPos.exitCode).toBe(EXIT_REFUSED);
    expect(JSON.parse(extraPos.stdout).reasonCode).toBe('unexpected_positional_arguments');

    // Subprocess bin/edu-ops invocation from unrelated cwd (/tmp)
    const binPath = resolve(import.meta.dir, '../bin/edu-ops');
    const sub = spawnSync(binPath, ['--version'], { cwd: tmpdir(), encoding: 'utf8' });
    expect(sub.status).toBe(EXIT_OK);
    expect(JSON.parse(sub.stdout).ok).toBe(true);
  });

  test('edu_ops_r2_uid_10000_isolation_and_lock_timeout: flock + setpriv plan, exit 75 -> owner_account_busy, secret scrub', () => {
    // Root drops to uid 10000 with flock + setpriv
    const rootPlan = buildIsolatedLaunchPlan({
      entryPath: '/opt/edu-ops/src/cli.ts',
      args: ['brief', '77001'],
      euid: 0,
    });
    expect(rootPlan.command).toBe('/usr/bin/flock');
    expect(rootPlan.usesSetpriv).toBe(true);
    expect(rootPlan.args.slice(0, 5)).toEqual([
      '--wait',
      '45',
      '--conflict-exit-code',
      '75',
      CANONICAL_LOCK_PATH,
    ]);
    expect(rootPlan.args).toContain('/usr/bin/setpriv');
    expect(rootPlan.args).toContain('--reuid=10000');
    expect(rootPlan.args).toContain('--regid=10000');
    expect(rootPlan.args).toContain('--clear-groups');
    expect(rootPlan.args).toContain('--no-env-file');

    // uid 10000 skips setpriv but keeps flock
    const ownerPlan = buildIsolatedLaunchPlan({
      entryPath: '/opt/edu-ops/src/cli.ts',
      args: ['brief', '77001'],
      euid: OWNER_UID,
    });
    expect(ownerPlan.usesSetpriv).toBe(false);
    expect(ownerPlan.args).not.toContain('/usr/bin/setpriv');

    // Unauthorized uid refused
    expect(() =>
      buildIsolatedLaunchPlan({
        entryPath: '/opt/edu-ops/src/cli.ts',
        args: ['brief', '77001'],
        euid: 1000,
      }),
    ).toThrow('uid_isolation_refused');

    // Secret-named extra env refused
    expect(() =>
      buildIsolatedLaunchPlan({
        entryPath: '/opt/edu-ops/src/cli.ts',
        args: ['brief', '77001'],
        euid: OWNER_UID,
        extraNonSecretEnv: { DC_ACADEMY_HTTP_PASSWORD: 'nope' },
      }),
    ).toThrow('secret_env_passthrough_forbidden');

    // flock conflict exit 75 -> owner_account_busy (exit 3)
    expect(() =>
      runIsolatedWorker(
        { entryPath: '/opt/edu-ops/src/cli.ts', args: ['brief', '77001'], euid: OWNER_UID },
        () => ({ status: LOCK_CONFLICT_EXIT_CODE, stdout: '', stderr: '', error: undefined }),
      ),
    ).toThrow('owner_account_busy');

    // consumeCredentialFromEnv scrubs DC_ACADEMY_HTTP_PASSWORD immediately
    const envCopy: Record<string, string | undefined> = {
      DC_ACADEMY_HTTP_USERNAME: 'synthetic-teacher',
      DC_ACADEMY_HTTP_PASSWORD: ['syn', 'pw'].join('-'),
    };
    const cred = consumeCredentialFromEnv(envCopy);
    expect(cred?.username).toBe('synthetic-teacher');
    expect(envCopy.DC_ACADEMY_HTTP_PASSWORD).toBeUndefined();
  });

  test('edu_ops_r4_item_bank_reads_and_card_urls & edu_ops_r5_tier0_catalog_local_hit_zero_http', async () => {
    const storeDir = makeTempStore();
    const { transport } = createFakeLmsTransport();
    const overrides: CliRuntimeOverrides = {
      storeDir,
      principal: PRINCIPAL,
      credential: syntheticCredential,
      transport,
    };

    // Direct storage.studyq.net PNG preview URL formula
    expect(computeItemCardUrl('1234567', 'obj')).toBe(
      'https://storage.studyq.net/data/contents/exam/d6-001/d4-23/d2-45/ek-1234567/1234567-examcard-obj.png',
    );
    expect(
      computeItemCardPreviews('12345678', { obj_option: 'Y', sbj_option: 'N', des_option: 'D' }).map(
        (p) => p.url,
      ),
    ).toEqual([
      'https://storage.studyq.net/data/contents/exam/d6-012/d4-34/d2-56/ek-12345678/12345678-examcard-obj.png',
      'https://storage.studyq.net/data/contents/exam/d6-012/d4-34/d2-56/ek-12345678/12345678-examcard-des.png',
    ]);

    // 1st item-bank categories -> LMS live
    const cat1 = await runCli(['item-bank', 'categories', '--cl1', '3', '--store-dir', storeDir], overrides);
    expect(cat1.exitCode).toBe(EXIT_OK);
    const cat1Json = JSON.parse(cat1.stdout);
    expect(cat1Json.data.categories).toHaveLength(2);
    expect(cat1Json.cache.hit).toBe(false);
    expect(cat1Json.cache.lmsCalls).toBeGreaterThan(0);

    // 2nd item-bank categories -> Tier 0 local hit, 0 LMS calls, <10ms
    const cat2 = await runCli(['item-bank', 'categories', '--cl1', '3', '--store-dir', storeDir], overrides);
    expect(cat2.exitCode).toBe(EXIT_OK);
    const cat2Json = JSON.parse(cat2.stdout);
    expect(cat2Json.cache.tier).toBe('tier0_immutable');
    expect(cat2Json.cache.hit).toBe(true);
    expect(cat2Json.cache.lmsCalls).toBe(0);
    expect(cat2Json.cache.latencyMs).toBeLessThan(10);

    // item-bank types (and totals alias)
    const types1 = await runCli(
      ['item-bank', 'types', '--cl1', '3', '--cl2', '10', '--cl3', '101', '--store-dir', storeDir],
      overrides,
    );
    expect(types1.exitCode).toBe(EXIT_OK);
    expect(JSON.parse(types1.stdout).data.types).toHaveLength(2);

    const totals2 = await runCli(
      ['item-bank', 'totals', '--cl1', '3', '--cl2', '10', '--cl3', '101', '--store-dir', storeDir],
      overrides,
    );
    expect(totals2.exitCode).toBe(EXIT_OK);
    expect(JSON.parse(totals2.stdout).cache.lmsCalls).toBe(0);

    // 1st item-bank list (GetExamList 50/page + difficulty filter + card URLs)
    const list1 = await runCli(
      [
        'item-bank',
        'list',
        '--cl1',
        '3',
        '--cl2',
        '10',
        '--cl3',
        '101',
        '--pat-no',
        '23',
        '--difficulty',
        '3',
        '--store-dir',
        storeDir,
      ],
      overrides,
    );
    expect(list1.exitCode).toBe(EXIT_OK);
    const list1Json = JSON.parse(list1.stdout);
    expect(list1Json.data.items).toHaveLength(1);
    expect(list1Json.data.items[0].examNo).toBe('1234567');
    expect(list1Json.data.items[0].cardUrl).toBe(
      'https://storage.studyq.net/data/contents/exam/d6-001/d4-23/d2-45/ek-1234567/1234567-examcard-obj.png',
    );
    expect(list1Json.data.items[0].previewUrls).toHaveLength(2);

    // 2nd item-bank list -> Tier 0 hit, 0 LMS calls, <10ms!
    const list2 = await runCli(
      [
        'item-bank',
        'list',
        '--cl1',
        '3',
        '--cl2',
        '10',
        '--cl3',
        '101',
        '--pat-no',
        '23',
        '--store-dir',
        storeDir,
      ],
      overrides,
    );
    expect(list2.exitCode).toBe(EXIT_OK);
    const list2Json = JSON.parse(list2.stdout);
    expect(list2Json.data.items).toHaveLength(2);
    expect(list2Json.cache.tier).toBe('tier0_immutable');
    expect(list2Json.cache.hit).toBe(true);
    expect(list2Json.cache.lmsCalls).toBe(0);
    expect(list2Json.cache.latencyMs).toBeLessThan(10);

    // Cached slice lookup without --pat-no using --cache-only -> 0 LMS calls
    const localSlice = await runCli(
      ['item-bank', 'list', '--cl1', '3', '--cl2', '10', '--cache-only', '--store-dir', storeDir],
      overrides,
    );
    expect(localSlice.exitCode).toBe(EXIT_OK);
    expect(JSON.parse(localSlice.stdout).data.items).toHaveLength(2);
    expect(JSON.parse(localSlice.stdout).cache.lmsCalls).toBe(0);

    // Catalog Tier 0 cache hit on 2nd call -> 0 LMS calls, <10ms
    const catalog1 = await runCli(['catalog', '--school-level', 'middle', '--store-dir', storeDir], overrides);
    expect(catalog1.exitCode).toBe(EXIT_OK);
    expect(JSON.parse(catalog1.stdout).data.entries).toHaveLength(2);

    const catalog2 = await runCli(
      ['catalog', '--school-level', 'middle', '--query', 'Answer', '--store-dir', storeDir],
      overrides,
    );
    expect(catalog2.exitCode).toBe(EXIT_OK);
    const catalog2Json = JSON.parse(catalog2.stdout);
    expect(catalog2Json.data.entries).toHaveLength(1);
    expect(catalog2Json.cache.hit).toBe(true);
    expect(catalog2Json.cache.lmsCalls).toBe(0);
    expect(catalog2Json.cache.latencyMs).toBeLessThan(10);
  });

  test('edu_ops_r6_tier1_watermark_incremental_sync: 2nd call 0 LMS calls, extended range reads the whole asked range, --fresh refreshes', async () => {
    const storeDir = makeTempStore();
    const seenWindows: Array<{ start: string; end: string }> = [];

    const { transport } = createFakeLmsTransport({
      onAssessmentQuery(params) {
        const start = params.get('start_date') ?? '';
        const end = params.get('end_date') ?? '';
        seenWindows.push({ start, end });
        if (start >= '2026-10-16') {
          return [
            {
              ass_no: '1001',
              test_gubun: '1161',
              p_no: '4003',
              testing_no: '6003',
              testing_name: 'Synthetic Monthly Exam Delta',
              apply_date: '2026-10-18',
              score: 92,
              o_questions: 18,
              questions: 20,
              wrong_ordinals: '5, 14',
            },
          ];
        }
        return [
          {
            ass_no: '1001',
            test_gubun: '1161',
            p_no: '4001',
            testing_no: '6001',
            testing_name: 'Synthetic Monthly Exam Base',
            apply_date: '2026-10-10',
            score: 85,
            o_questions: 17,
            questions: 20,
            wrong_ordinals: '3, 12, 19',
          },
        ];
      },
    });

    const overrides: CliRuntimeOverrides = {
      storeDir,
      principal: PRINCIPAL,
      credential: syntheticCredential,
      transport,
      now: () => Date.parse('2026-10-20T03:00:00Z'),
    };

    // Call 1: cold miss -> queries full 2026-10-01..2026-10-15
    const r1 = await runCli(
      ['assessments', '77001', '--start-date', '2026-10-01', '--end-date', '2026-10-15', '--store-dir', storeDir],
      overrides,
    );
    expect(r1.exitCode).toBe(EXIT_OK);
    expect(seenWindows).toEqual([{ start: '2026-10-01', end: '2026-10-15' }]);
    // o_questions (objective item count) is never reported as the correct count.
    for (const row of JSON.parse(r1.stdout).data.results as Array<{ correct_count: number | null }>) {
      expect(row.correct_count).toBeNull();
    }

    // Call 2: within watermark (endDate <= 2026-10-15) -> 0 LMS calls, <10ms!
    const r2 = await runCli(
      ['assessments', '77001', '--start-date', '2026-10-01', '--end-date', '2026-10-15', '--store-dir', storeDir],
      overrides,
    );
    expect(r2.exitCode).toBe(EXIT_OK);
    const r2Json = JSON.parse(r2.stdout);
    expect(r2Json.cache.tier).toBe('tier1_watermark');
    expect(r2Json.cache.hit).toBe(true);
    expect(r2Json.cache.lmsCalls).toBe(0);
    // Rows cached before the o_questions fix carry a number there; a cache hit never reports it.
    {
      const db = new Database(join(storeDir, 'edu-ops-cache.sqlite'));
      db.run('UPDATE object_assessment_result SET correct_count = 17');
      db.close();
    }
    const r2b = await runCli(
      ['assessments', '77001', '--start-date', '2026-10-01', '--end-date', '2026-10-15', '--store-dir', storeDir],
      overrides,
    );
    const r2bJson = JSON.parse(r2b.stdout);
    expect(r2bJson.cache.tier).toBe('tier1_watermark');
    expect(r2bJson.data.results.length).toBeGreaterThan(0);
    for (const row of r2bJson.data.results as Array<{ correct_count: number | null }>) {
      expect(row.correct_count).toBeNull();
    }
    expect(r2Json.cache.latencyMs).toBeLessThan(10);
    expect(seenWindows).toHaveLength(1);

    // Call 3: extends window to 2026-10-20 -> the whole asked range is read in one query
    const r3 = await runCli(
      ['assessments', '77001', '--start-date', '2026-10-01', '--end-date', '2026-10-20', '--store-dir', storeDir],
      overrides,
    );
    expect(r3.exitCode).toBe(EXIT_OK);
    const r3Json = JSON.parse(r3.stdout);
    expect(r3Json.cache.source).toBe('lms_live');
    expect(r3Json.data.incrementalDelta).toBeNull();
    expect(r3Json.data.queriedLmsWindow).toEqual({ startDate: '2026-10-01', endDate: '2026-10-20' });
    expect(seenWindows[1]).toEqual({ start: '2026-10-01', end: '2026-10-20' });
    // the cache keeps what the earlier read found (6001) beside the daily test (6002)
    const testingNos = (r3Json.data.results as Array<{ testing_no: string }>).map((x) => x.testing_no);
    expect(testingNos).toContain('6001');
    expect(testingNos).toContain('6002');

    // Call 4: --fresh forces full window refresh
    const r4 = await runCli(
      [
        'assessments',
        '77001',
        '--start-date',
        '2026-10-01',
        '--end-date',
        '2026-10-20',
        '--fresh',
        '--store-dir',
        storeDir,
      ],
      overrides,
    );
    expect(r4.exitCode).toBe(EXIT_OK);
    expect(seenWindows[2]).toEqual({ start: '2026-10-01', end: '2026-10-20' });
  });

  test('edu_ops_r7_tier2_ttl_and_fresh_override: prestudy & today dailyrecord expire after 10m TTL or --fresh / --for-write', async () => {
    const storeDir = makeTempStore();
    const { transport } = createFakeLmsTransport();
    let fakeNow = Date.parse('2026-10-15T01:00:00Z'); // 10:00 KST

    const overrides: CliRuntimeOverrides = {
      storeDir,
      principal: PRINCIPAL,
      credential: syntheticCredential,
      transport,
      now: () => fakeNow,
    };

    // 1st prestudy -> LMS live
    const p1 = await runCli(['prestudy', '77001', '--store-dir', storeDir], overrides);
    expect(p1.exitCode).toBe(EXIT_OK);
    expect(JSON.parse(p1.stdout).cache.hit).toBe(false);
    expect(JSON.parse(p1.stdout).cache.lmsCalls).toBeGreaterThan(0);

    // 2nd prestudy at +5 min (within 10m TTL) -> 0 LMS calls, <10ms
    fakeNow += 5 * 60 * 1000;
    const p2 = await runCli(['prestudy', '77001', '--store-dir', storeDir], overrides);
    expect(p2.exitCode).toBe(EXIT_OK);
    const p2Json = JSON.parse(p2.stdout);
    expect(p2Json.cache.tier).toBe('tier2_live');
    expect(p2Json.cache.hit).toBe(true);
    expect(p2Json.cache.lmsCalls).toBe(0);
    expect(p2Json.cache.latencyMs).toBeLessThan(10);

    // 3rd prestudy at +11 min (past 600s TTL) -> automatically refreshes from LMS
    fakeNow += (TIER2_FRESH_FOR_S + 60) * 1000;
    const p3 = await runCli(['prestudy', '77001', '--store-dir', storeDir], overrides);
    expect(p3.exitCode).toBe(EXIT_OK);
    expect(JSON.parse(p3.stdout).cache.hit).toBe(false);
    expect(JSON.parse(p3.stdout).cache.lmsCalls).toBeGreaterThan(0);

    // 4th prestudy at +12 min with --fresh -> forces live refresh even inside TTL
    fakeNow += 60 * 1000;
    const p4 = await runCli(['prestudy', '77001', '--fresh', '--store-dir', storeDir], overrides);
    expect(p4.exitCode).toBe(EXIT_OK);
    expect(JSON.parse(p4.stdout).cache.hit).toBe(false);
    expect(JSON.parse(p4.stdout).cache.lmsCalls).toBeGreaterThan(0);

    // Today's dailyrecord with --for-write ALWAYS bypasses cache
    const dr1 = await runCli(['dailyrecord', 'get', '77001', '--date', 'today', '--store-dir', storeDir], overrides);
    expect(dr1.exitCode).toBe(EXIT_OK);
    const dr2 = await runCli(['dailyrecord', 'get', '77001', '--date', 'today', '--store-dir', storeDir], overrides);
    expect(JSON.parse(dr2.stdout).cache.lmsCalls).toBe(0);
    const drWrite = await runCli(
      ['dailyrecord', 'get', '77001', '--date', 'today', '--for-write', '--store-dir', storeDir],
      overrides,
    );
    expect(drWrite.exitCode).toBe(EXIT_OK);
    expect(JSON.parse(drWrite.stdout).cache.hit).toBe(false);
    expect(JSON.parse(drWrite.stdout).cache.lmsCalls).toBeGreaterThan(0);
  });

  test('edu_ops_r3_read_parity_across_twelve_domains & edu_ops_r8_native_sql_functions_fast_path', async () => {
    const storeDir = makeTempStore();
    const { transport } = createFakeLmsTransport({ colleagueDayRecordDenied: true });
    const overrides: CliRuntimeOverrides = {
      storeDir,
      principal: PRINCIPAL,
      credential: syntheticCredential,
      transport,
      expectedPagePins: INVENTED_PAGE_PINS,
      now: () => Date.parse('2026-10-15T01:00:00Z'),
    };

    // student list & show (strips user_jumin)
    const stuList = await runCli(['student', 'list', '--store-dir', storeDir], overrides);
    expect(stuList.exitCode).toBe(EXIT_OK);
    const stuListJson = JSON.parse(stuList.stdout);
    expect(stuListJson.data.students[0].user_jumin).toBeUndefined();

    // textbook-results (and alias textbook results)
    const tb = await runCli(['textbook-results', '77001', '--store-dir', storeDir], overrides);
    expect(tb.exitCode).toBe(EXIT_OK);
    const tbJson = JSON.parse(tb.stdout);
    expect(tbJson.data.sections[0].correctCount).toBe(2);
    expect(tbJson.data.sections[0].wrongOrdinals).toEqual(['2']);

    // paper show & #code decoding
    const paper = await runCli(['paper', 'show', '--paper-no', '4001', '--store-dir', storeDir], overrides);
    expect(paper.exitCode).toBe(EXIT_OK);
    expect(JSON.parse(paper.stdout).data.examList).toHaveLength(2);
    // a printed code with or without '#', any case, names the same paper (positional or --paper-code)
    for (const args of [['#5X3'], ['5X3'], ['5x3'], ['--paper-code', '5X3']]) {
      const byCode = await runCli(['paper', 'show', ...args, '--store-dir', storeDir], overrides);
      expect({ args, exit: byCode.exitCode }).toEqual({ args, exit: EXIT_OK });
      expect(JSON.parse(byCode.stdout).data.examList).toHaveLength(2);
      expect(JSON.parse(byCode.stdout).data.paperCode).toBe('#5X3');
    }
    // digits stay a paperNo even with spaces around them (never decoded as a code), and --paper-no never takes a code
    for (const args of [[' 3456 '], ['--paper-no', '#5X3']]) {
      const refused = await runCli(['paper', 'show', ...args, '--store-dir', storeDir], overrides);
      expect({ args, ok: refused.exitCode === EXIT_OK }).toEqual({ args, ok: false });
    }

    // items (item info)
    const items = await runCli(['items', '1234567', '--store-dir', storeDir], overrides);
    expect(items.exitCode).toBe(EXIT_OK);
    expect(JSON.parse(items.stdout).data.answers[0].cardUrl).toContain('1234567-examcard-obj.png');

    // prestudy expired video + AI report preserved
    const psDetail = await runCli(['prestudy', '--prestudy-key', '81001', '--store-dir', storeDir], overrides);
    expect(psDetail.exitCode).toBe(EXIT_OK);
    const psDetailJson = JSON.parse(psDetail.stdout);
    expect(psDetailJson.data.videoExpired).toBe(true);
    expect(psDetailJson.data.aiReport).not.toBeNull();

    // dailyrecord get: openHomeWorkRate ancestor-row parsing + colleague permission_block on LMS denial
    const dr = await runCli(['dailyrecord', 'get', '77001', '--date', '2026-10-14', '--store-dir', storeDir], overrides);
    expect(dr.exitCode).toBe(EXIT_OK);
    const drFields = JSON.parse(dr.stdout).data.records[0].fields as Array<{ field: string; value: string | null }>;
    expect(drFields.find((f) => f.field === 'progress')?.value).toBe('Unit 4-5 completed');
    expect(drFields.find((f) => f.field === 'previousHomeworkAssessment')?.value).toBe('90%');

    const drColleague = await runCli(
      ['dailyrecord', 'get', '77001', '--date', '2026-10-14', '--teacher', '99002', '--store-dir', storeDir],
      overrides,
    );
    expect(drColleague.exitCode).toBe(EXIT_OK);
    expect(JSON.parse(drColleague.stdout).data.records[0].causeClass).toBe('permission_block');

    // cism get
    const cism = await runCli(['cism', 'get', '--date', '2026-10-15', '--teacher', '99002', '--store-dir', storeDir], overrides);
    expect(cism.exitCode).toBe(EXIT_OK);
    expect(JSON.parse(cism.stdout).data.teacherKey).toBe('99002');

    // attendance
    const att = await runCli(['attendance', '--date', '2026-10-15', '--store-dir', storeDir], overrides);
    expect(att.exitCode).toBe(EXIT_OK);
    expect(JSON.parse(att.stdout).data.rows).toHaveLength(1);

    // alimtalk list (and --format table)
    const alim = await runCli(['alimtalk', 'list', '77001', '--format', 'table', '--store-dir', storeDir], overrides);
    expect(alim.exitCode).toBe(EXIT_OK);
    expect(alim.stdout).toContain('# edu-ops alimtalk list');

    // brief answers locally only when each part it shows was read and is still current: read the parts not read above
    for (const argv of [
      ['assessments', '77001', '--since', '2026-09-16', '--items'],
      ['dailyrecord', 'get', '77001'],
      ['prestudy', '77001'],
    ]) {
      expect((await runCli([...argv, '--store-dir', storeDir], overrides)).exitCode).toBe(EXIT_OK);
    }

    // brief fast path uses native sql_student_cache_brief with 0 LMS calls in <10ms!
    const brief = await runCli(['brief', '77001', '--store-dir', storeDir], overrides);
    expect(brief.exitCode).toBe(EXIT_OK);
    const briefJson = JSON.parse(brief.stdout);
    expect(briefJson.cache.hit).toBe(true);
    expect(briefJson.cache.lmsCalls).toBe(0);
    expect(briefJson.cache.latencyMs).toBeLessThan(10);
    expect(briefJson.data.cacheBrief.student_id).toBe('77001');
    expect(briefJson.data.cacheBrief.books_count).toBeGreaterThanOrEqual(1);
    expect(briefJson.data.cacheBrief.lesson_records_count).toBeGreaterThanOrEqual(1);
    expect(briefJson.data.cacheBrief.alimtalk_count).toBeGreaterThanOrEqual(1);

    // Native SQL functions direct check (sql_alimtalk_dedup_check & sql_cache_tier_health)
    const cache = new AcademyReadCache({ storeDir });
    try {
      const dedup = cache.sqlAlimtalkDedupCheck('77001', '2026-10-15');
      expect(dedup).toHaveLength(1);
      expect(dedup[0]!.alim_key).toBe('500001');
      const health = cache.sqlCacheTierHealth();
      expect(health.length).toBeGreaterThan(0);
    } finally {
      cache.close();
    }
  });

  test('edu_ops_r9_sync_atomic_spool_and_watermark_commit: 0600 atomic spool & failed ont index preserves prior watermark', () => {
    const storeDir = makeTempStore();
    const spoolDir = join(storeDir, 'spool');

    // Atomic 0600 spool write with no leftover .tmp files
    const written = writeSpoolPartitionAtomic(
      spoolDir,
      'item_bank_entry',
      'cl1_3_cl2_10',
      [{ exam_no: '1234567', cl1: '3', cl2: '10' }],
      '2026-10-15T01:00:00Z',
    );
    const st = lstatSync(written.path);
    expect(st.mode & 0o777).toBe(0o600);
    const files = readdirSync(join(spoolDir, 'item_bank_entry'));
    expect(files).toEqual(['cl1_3_cl2_10.jsonl']);

    // Watermark advances on exit 0, stays UNCHANGED when ont index fails!
    let shouldFail = false;
    const cache = new AcademyReadCache({
      storeDir,
      ontRunner: {
        indexSource: () => (shouldFail ? { exitCode: 1, stderr: 'simulated failure' } : { exitCode: 0, stderr: '' }),
      },
    });
    try {
      cache.commitSpoolAndWatermark({
        source: 'assessment_result',
        scopeKey: '77001|all',
        partitionName: 'assess_77001',
        watermarkValue: '2026-10-10',
        records: [{ student_id: '77001', ass_no: '1001', testing_no: '6001', taken_date: '2026-10-10' }],
      });
      expect(cache.getWatermark('tier1_watermark', 'assessment_result', '77001|all')?.watermark_value).toBe(
        '2026-10-10',
      );

      // Now simulate ont index failure -> throws index_failed (exit 3) and preserves 2026-10-10!
      shouldFail = true;
      let caughtCode = '';
      let caughtExit = 0;
      try {
        cache.commitSpoolAndWatermark({
          source: 'assessment_result',
          scopeKey: '77001|all',
          partitionName: 'assess_77001',
          watermarkValue: '2026-10-20',
          records: [{ student_id: '77001', ass_no: '1001', testing_no: '6003', taken_date: '2026-10-20' }],
        });
      } catch (err) {
        caughtCode = err instanceof Error ? err.message : '';
        caughtExit = (err as { exitCode?: number }).exitCode ?? 0;
      }
      expect(caughtCode).toBe('index_failed');
      expect(caughtExit).toBe(EXIT_UNAVAILABLE);
      expect(cache.getWatermark('tier1_watermark', 'assessment_result', '77001|all')?.watermark_value).toBe(
        '2026-10-10',
      );
    } finally {
      cache.close();
    }
  });

  test('edu_ops_r10_read_commands_forbid_write_routes & edu_ops_r11_drive_excluded_from_operational_reads', () => {
    // Write-classed LMS servlet routes are refused fail-closed
    expect(() =>
      guardReadOnlyRequest('https://dc.gang-a.kr/servlet/controller.cct.tutor.DayRecordServlet', {
        method: 'POST',
        body: 'reqCmd=udtPrg&prg_txt=test',
      }),
    ).toThrow('write_forbidden');

    expect(() =>
      guardReadOnlyRequest(
        'https://dc.gang-a.kr/servlet/controller.appui.alimtalk.AlimtalkServlet?p_process=sendMultiStudyReport',
        { method: 'POST', body: '{}' },
      ),
    ).toThrow('write_forbidden');

    // TestpageSelectExServlet create=1 flags are refused fail-closed
    expect(() =>
      assertNoTestpageCreateFlags(
        JSON.stringify({ incorrect: { create: 1 }, similar: { create: 0 }, advance: { create: 0 }, report: { create: 0 } }),
      ),
    ).toThrow('write_forbidden');

    expect(() =>
      guardReadOnlyRequest('https://dc.gang-a.kr/servlet/controller.common.TestpageSelectExServlet', {
        method: 'POST',
        body: new URLSearchParams({
          p_process: 'getWrongAnswerNoteResult',
          condition: JSON.stringify({ incorrect: { create: 0 }, report: { create: 1 } }),
        }).toString(),
      }),
    ).toThrow('write_forbidden');

    // The vendor's report request exactly as probed passes the guard; any bypass is refused (review 271 R1 findings 1-2).
    const SELECT_EX = 'https://dc.gang-a.kr/servlet/controller.common.TestpageSelectExServlet';
    const vendorCondition = (over: Record<string, unknown> = {}) =>
      JSON.stringify({ testing_no: 6101, pri_no: 77001, student_name: 'Student Alpha', score: { create: 0 }, incorrect: { create: 0 }, similar: { create: 0 }, advance: { create: 0 }, report: { create: 1 }, ...over });
    expect(() =>
      guardReadOnlyRequest(SELECT_EX, { method: 'POST', body: new URLSearchParams({ p_process: 'getStudyResultSingleTestingSingleUser', condition: vendorCondition() }).toString() }),
    ).not.toThrow();
    for (const body of [
      new URLSearchParams({ p_process: 'getStudyResultSingleTestingSingleUser', condition: vendorCondition({ similar: { create: 1 } }) }),
      new URLSearchParams({ p_process: 'getStudyResultMultiTestingMultiUser', condition: vendorCondition() }),
      new URLSearchParams({ p_process: 'getStudyResultSingleTestingSingleUser', condition: vendorCondition({ score: { create: 1 } }) }),
      new URLSearchParams([['p_process', 'getStudyResultSingleTestingSingleUser'], ['condition', vendorCondition()], ['condition', vendorCondition({ similar: { create: 1 } })]]),
    ]) {
      expect(() => guardReadOnlyRequest(SELECT_EX, { method: 'POST', body: body.toString() })).toThrow('write_forbidden');
    }

    // Google Drive URLs are forbidden on operational read paths (R11)
    expect(() => assertNoDriveOperationalRead('https://www.googleapis.com/drive/v3/files')).toThrow(
      'drive_read_forbidden',
    );
    expect(() => guardReadOnlyRequest('https://drive.google.com/file/d/12345', { method: 'GET' })).toThrow(
      'drive_read_forbidden',
    );
  });
});

// ---- alimtalk plan --student: report_seq from the DailyRecord row (2026-12-09 fix) ----------------
// Page shape follows the live send_studyreport_alimtalk.jsp (unquoted numeric keys, single-quoted date,
// numeric student_key/report_seq, a commented-out sample block); every value here is synthetic.
function makeLiveShapedAlimtalkPage(reportDate: string, sentAlimKey: number, studentKey: number | null = 77001): string {
  const entry = {
    student_name: 'Student Alpha',
    ...(studentKey === null ? {} : { student_key: studentKey }),
    sent_is_reserve: 0,
    sent_alim_key: sentAlimKey,
    report_seq: 6601,
    parent_phone: '000-0000-0000',
    sent_datetime: sentAlimKey > 0 ? reportDate + ' 17:33:26' : '',
  };
  return `<!DOCTYPE html><html><head><title>STUDY REPORT</title></head><body><script>
    var allList = ${JSON.stringify([entry])};
    /*
    var allList = [
      {student_key:1, student_name:'sample', report_seq:1, sent_alim_key:0},
    ];
    */
    var targetList = [6601];
    var currentReportSeq = null;
    var reportWindow = null;
    var reportDate = '${reportDate}';
    var schoolKey = 88001;
    var sendUserKey = 99001;
  </script></body></html>`;
}

function makePlanAlimtalkTransport(reportDate: string, sentAlimKey: number, studentKey: number | null = 77001) {
  const paths: string[] = [];
  const transport: DailyReportAlimtalkTransport = {
    async requireFreshAuth() {},
    async get(path: string): Promise<HttpResponseLike> {
      paths.push(path);
      if (path.startsWith('/alimtalk/send_studyreport_alimtalk.jsp')) {
        return { status: 200, body: makeLiveShapedAlimtalkPage(reportDate, sentAlimKey, studentKey) };
      }
      if (path.includes('p_process=AlimtalkList')) {
        return { status: 200, body: listAnswer(path, `<html><body><table><tr><th>No</th></tr></table>${listPageEnd('2026-10')}</body></html>`) };
      }
      return { status: 404, body: 'not found' };
    },
    async postForm(): Promise<HttpResponseLike> {
      throw new Error('plan must not post');
    },
    async postJson(): Promise<HttpResponseLike> {
      throw new Error('plan must not post');
    },
  };
  return { transport, paths };
}

describe('alimtalk plan --student resolves report_seq from the DailyRecord row', () => {
  const date = '2026-10-14';
  const base = (storeDir: string, reportSeq?: string, sentAlimKey = 0, pageStudentKey: number | null = 77001) => {
    const { transport } = createFakeLmsTransport({ dayRecordReportSeq: reportSeq });
    const alim = makePlanAlimtalkTransport(date, sentAlimKey, pageStudentKey);
    const overrides: CliRuntimeOverrides = {
      storeDir,
      principal: PRINCIPAL,
      credential: syntheticCredential,
      transport,
      alimtalkTransport: alim.transport,
      now: () => Date.parse('2026-10-15T01:00:00Z'),
    };
    return { overrides, alim };
  };

  test('dailyrecord get exposes reportSeq and plan --student targets it', async () => {
    const storeDir = makeTempStore();
    const { overrides, alim } = base(storeDir);
    const dr = await runCli(['dailyrecord', 'get', '77001', '--date', date, '--store-dir', storeDir], overrides);
    expect(dr.exitCode).toBe(EXIT_OK);
    expect(JSON.parse(dr.stdout).data.records[0].reportSeq).toBe('6601');
    expect(JSON.parse(dr.stdout).data.records[0].reportState).toBe('created');
    // Code labels come from the read (the page's radio table), as the skills require.
    const drData = JSON.parse(dr.stdout).data;
    expect(drData.assessmentCodeLabels.previousHomeworkAssessment['1']).toBe('숙제 수행도 C');
    expect(Object.values(drData.assessmentCodeLabels.previousHomeworkAssessment)).not.toContain('숙제 수행도 C⁺');
    expect(drData.assessmentCodeLabels.dailyTestAssessment['0']).toBe('미실시');
    for (const f of drData.records[0].fields as Array<{ field: string; value: string; label?: string }>) {
      const table = drData.assessmentCodeLabels[f.field] as Record<string, string> | undefined;
      if (table && Object.hasOwn(table, f.value)) expect(f.label).toBe(table[f.value]);
    }
    expect(
      (drData.records[0].fields as Array<{ field: string }>).some(
        (f) => f.field === 'previousHomeworkAssessment' || f.field === 'dailyTestAssessment',
      ),
    ).toBe(true);

    const plan = await runCli(['alimtalk', 'plan', '--date', date, '--student', '77001', '--store-dir', storeDir], overrides);
    expect(plan.exitCode).toBe(EXIT_OK);
    const json = JSON.parse(plan.stdout);
    expect(json.data.targetSource).toEqual({ from: 'dailyrecord get', studentKey: '77001', recordKeys: ['5501'], reportSeq: '6601' });
    expect(json.data.plan.targetReportSeqList).toEqual(['6601']);
    expect(json.data.plan.targetSummary[0].studentKey).toBe('77001');
    expect(json.data.writesAttempted).toBe(0);
    expect(alim.paths.some((p) => p.includes('target_report_seq_list=6601'))).toBe(true);
    // The parent's phone stays out of CLI output; only the 0600 --out plan file keeps the raw target for send.
    expect(plan.stdout).not.toContain('parent_phone');
    const outPath = join(storeDir, 'plan.json');
    const saved = await runCli(
      ['alimtalk', 'plan', '--date', date, '--student', '77001', '--out', outPath, '--store-dir', storeDir],
      overrides,
    );
    expect(saved.stdout).not.toContain('000-0000-0000');
    expect(JSON.parse(readFileSync(outPath, 'utf8')).sendPayload.targetData[0].parent_phone).toBe('000-0000-0000');
  });

  test('a student or record key as --target refuses alimtalk_target_not_found (invalid_input)', async () => {
    const storeDir = makeTempStore();
    const { overrides } = base(storeDir);
    const res = await runCli(['alimtalk', 'plan', '--date', date, '--target', '5501', '--store-dir', storeDir], overrides);
    expect(res.exitCode).toBe(EXIT_REFUSED);
    const json = JSON.parse(res.stdout);
    expect(json.reasonCode).toBe('alimtalk_target_not_found');
    expect(json.causeClass).toBe('invalid_input');
  });

  test('report_seq 0 refuses study_report_not_created before any Alimtalk read', async () => {
    const storeDir = makeTempStore();
    const { overrides, alim } = base(storeDir, '0');
    const res = await runCli(['alimtalk', 'plan', '--date', date, '--student', '77001', '--store-dir', storeDir], overrides);
    expect(res.exitCode).toBe(EXIT_UNAVAILABLE);
    const json = JSON.parse(res.stdout);
    expect(json.ok).toBe(false);
    expect(json.causeClass).toBe('no_data');
    expect(json.reasonCode).toBe('study_report_not_created');
    expect(alim.paths).toHaveLength(0);
  });

  test('a send page naming another student, or none, refuses before any --out file is written', async () => {
    for (const pageStudent of [77009, null]) {
      const storeDir = makeTempStore();
      const { overrides } = base(storeDir, undefined, 0, pageStudent);
      const outPath = join(storeDir, 'plan.json');
      const res = await runCli(
        ['alimtalk', 'plan', '--date', date, '--student', '77001', '--out', outPath, '--store-dir', storeDir],
        overrides,
      );
      expect(res.exitCode).toBe(EXIT_UNAVAILABLE);
      expect(JSON.parse(res.stdout).reasonCode).toBe('report_target_student_mismatch');
      expect(existsSync(outPath)).toBe(false);
    }
  });

  test('an already sent report refuses alimtalk_already_sent', async () => {
    const storeDir = makeTempStore();
    const { overrides } = base(storeDir, undefined, 70001);
    const res = await runCli(['alimtalk', 'plan', '--date', date, '--student', '77001', '--store-dir', storeDir], overrides);
    expect(res.exitCode).toBe(EXIT_REFUSED);
    expect(JSON.parse(res.stdout).reasonCode).toBe('alimtalk_already_sent');
  });

  test('--student with --target, or without --date, refuses alimtalk_plan_invalid', async () => {
    const storeDir = makeTempStore();
    const { overrides, alim } = base(storeDir);
    const both = await runCli(
      ['alimtalk', 'plan', '--date', date, '--student', '77001', '--target', '6601', '--store-dir', storeDir],
      overrides,
    );
    expect(JSON.parse(both.stdout).reasonCode).toBe('alimtalk_plan_invalid');
    const noDate = await runCli(['alimtalk', 'plan', '--student', '77001', '--store-dir', storeDir], overrides);
    expect(JSON.parse(noDate.stdout).reasonCode).toBe('alimtalk_plan_invalid');
    expect(alim.paths).toHaveLength(0);
  });
});

describe('edu-ops report formative through the read guard (review 271 R1 finding 2)', () => {
  test('report formative sends the vendor report request as a read and writes the printed type input with the LMS class key', async () => {
    const storeDir = makeTempStore();
    const { transport, requests } = createFakeLmsTransport();
    const out = join(storeDir, 'printed-input.json');
    const res = await runCli(['report', 'formative', '77001', '--testing-no', '6101', '--out', out], {
      storeDir,
      principal: PRINCIPAL,
      credential: syntheticCredential,
      transport,
    });
    expect(res.exitCode).toBe(0);
    const data = JSON.parse(res.stdout).data;
    expect(data).toMatchObject({ vendorReportType: 16, reportType: 'ganga', view: 'GaReportView', classNo: '4401' });
    expect(statSync(out).mode & 0o777).toBe(0o600);
    expect(JSON.parse(readFileSync(out, 'utf8'))).toMatchObject({ reportType: 'ganga', keys: { testingNo: '6101', studentKey: '77001', classNo: '4401' } });
    const item = requests.find((r) => r.path.endsWith('TestpageSelectExServlet'));
    expect(JSON.parse(new URLSearchParams(item!.body).get('condition')!)).toEqual({
      testing_no: 6101, pri_no: 77001, student_name: 'Student Alpha', score: { create: 0 }, incorrect: { create: 0 }, similar: { create: 0 }, advance: { create: 0 }, report: { create: 1 },
    });
    expect(new URLSearchParams(requests.find((r) => r.path.endsWith('ReportViewServlet'))!.body).get('p_cls_no')).toBe('4401');
    // An existing --out is refused (never overwritten).
    const again = await runCli(['report', 'formative', '77001', '--testing-no', '6101', '--out', out], { storeDir, principal: PRINCIPAL, credential: syntheticCredential, transport });
    expect(JSON.parse(again.stdout).reasonCode).toBe('output_exists_or_unwritable');
  });
});

// A read must say what it did not find: the teacher decides from it whether a student did not submit or made no mistake.
describe('edu-ops reads name what they did not find', () => {
  const at = (iso: string, wrongNoteRows?: Array<Record<string, unknown>>) => {
    const storeDir = makeTempStore();
    const { transport, requests } = createFakeLmsTransport({ wrongNoteRows });
    let nowIso = iso;
    const o: CliRuntimeOverrides = {
      storeDir,
      principal: PRINCIPAL,
      credential: syntheticCredential,
      transport,
      now: () => Date.parse(nowIso),
    };
    const run = async (argv: string[]) => {
      const res = await runCli([...argv, '--store-dir', storeDir], o);
      return { exit: res.exitCode, json: JSON.parse(res.stdout), stdout: res.stdout };
    };
    const noteReads = () => requests.filter((r) => r.body.includes('getWrongAnswerNoteResult')).length;
    return { storeDir, requests, run, noteReads, setNow: (v: string) => { nowIso = v; } };
  };
  const NOW = '2026-10-15T01:00:00Z';

  test('textbook-results: listed rows carry sectionsState, sectionsTotal and no hint', async () => {
    const { run } = at(NOW);
    const r = await run(['textbook-results', '77001']);
    expect(r.exit).toBe(EXIT_OK);
    expect(r.json.data).toMatchObject({ sectionsState: 'listed', sectionsTotal: 1, sectionsHint: null });
    expect(r.json.data.sections).toHaveLength(1);
  });

  test('textbook-results: an empty wrong-answer list is none_listed, which proves no submission either way', async () => {
    const { run } = at(NOW, []);
    const r = await run(['textbook-results', '77001']);
    expect(r.json.data).toMatchObject({ sectionsState: 'none_listed', sectionsTotal: 0, sections: [] });
    expect(r.json.data.sectionsHint).toContain('does not prove a submission or its absence');
    expect(r.json.data.sectionsHint).toContain('edu-ops assessments <student>');
  });

  test('textbook-results: rows that --unit filtered out are filtered_out, with the unfiltered count', async () => {
    const { run } = at(NOW);
    const r = await run(['textbook-results', '77001', '--unit', '9']);
    expect(r.json.data).toMatchObject({ sectionsState: 'filtered_out', sectionsTotal: 0, sections: [], unitUnreadable: 0 });
    expect(r.json.data.sectionsHint).toContain('1 row(s)');
    expect(r.json.data.sectionsHint).toContain('without --unit');
  });

  test('unitOfTitle and inUnit match unit codes without substring drift', () => {
    expect(unitOfTitle('[필수예제] 2-1 Synthetic')).toEqual(['2-1']);
    expect(unitOfTitle('11-2 Synthetic')).toEqual(['11-2']);
    expect(inUnit('2-1', '1')).toBe(false);
    expect(inUnit('11-2', '1')).toBe(false);
    expect(inUnit('4-5-1', '4-5')).toBe(true);
    expect(inUnit('14-5', '4-5')).toBe(false);
    expect(unitOfTitle('3 name')).toEqual(['3']);
    expect(unitOfTitle('[TAG] 03. name')).toEqual(['3']);
    expect(unitOfTitle('3단원 평가')).toEqual(['3']);
    expect(unitOfTitle('3월 모의고사')).toEqual([]);
    expect(unitOfTitle('3월')).toEqual([]);
    expect(unitOfTitle('01. chapter(1-3 name)')).toEqual(['1-3']);
    expect(unitOfTitle('02. chapter(1-3 name)')).toEqual(['2']);
    expect(unitOfTitle('4-1~4-3 종합')).toEqual(['4-1', '4-2', '4-3']);
    expect(unitOfTitle('4-1~4-3').some((u) => inUnit(u, '4-2'))).toBe(true);
    expect(unitOfTitle('4-1~4-3').some((u) => inUnit(u, '4'))).toBe(true);
    // the edition of the book stands before the unit
    expect(unitOfTitle('[필수예제] [가우스] 5-1-2 1-2 가상주제B - 1')).toEqual(['1-2']);
    expect(unitOfTitle('[필수예제] [가우스] 3-1 02-4. 가상')).toEqual(['2-4']);
    // one server unit that joins printed ones
    expect(unitOfTitle('1-1 가 / 1-2 나')).toEqual(['1-1', '1-2']);
    expect(unitOfTitle('1-1. 가~2. 나')).toEqual(['1-1', '1-2']);
    expect(unitOfTitle('1-3 가 / 2-4 나')).toEqual(['1-3', '2-4']);
    expect(unitOfTitle('[DT/ZT] 2-2-3 진분수의 곱셈~2-2-4 여러 가지 분수의 곱셈 - 가상')).toEqual(['2-2-3', '2-2-4']);
    expect(unitOfTitle('01. chapter(1-1 가~1-2 나)')).toEqual(['1-1', '1-2']);
    expect(unitOfTitle('01. chapter(1-1 가 / 1-2 나)')).toEqual(['1-1', '1-2']);
    // after an edition: a chapter, a range; a bare number may belong to the name, so it is counted as unreadable
    expect(unitOfTitle('[대단원총괄평가] [가우스] 5-1-2 6단원 가상')).toEqual(['6']);
    expect(unitOfTitle('[필수예제] [가우스] 5-1-2 1-2~1-3 가상')).toEqual(['1-2', '1-3']);
    expect(unitOfTitle('[대단원총괄평가] [가우스] 5-1-2 2 정수와 유리수 대단원 총괄')).toEqual([]);
    expect(unitOfTitle('1-3 5 / 7 나누기')).toEqual([]);
    expect(unitOfTitle('1-3 3~5의 덧셈')).toEqual([]);
    expect(unitOfTitle('1-3 분수 5 / 7 나누기')).toEqual(['1-3']);
    expect(unitOfTitle('1-1 가 / 1-2 나 ~ 1-4 다')).toEqual([]);
    // a range is read whole or counted as unreadable, never cut to its first unit
    expect(unitOfTitle('4-1 ~ 3 종합')).toEqual(['4-1', '4-2', '4-3']);
    expect(unitOfTitle('1~3단원 평가')).toEqual(['1', '2', '3']);
    for (const cut of ['4-1 ~ 5-2 종합', '4-1~5-2', '3-5 ~ 4-2과 종합', '01. chapter(1-3~2-1)', '4-3 ~ 4-1 종합']) expect(unitOfTitle(cut)).toEqual([]);
    expect(unitOfTitle('01. chapter(1-3~5 name)')).toEqual(['1-3', '1-4', '1-5']);
  });

  test('textbook-results --unit matches exact codes, expands ranges, counts unreadable titles, and ignores v3 cache', async () => {
    const rows = [
      { testing_no: 6301, testing_name: '[필수예제] 2-1 Two One', apply_date: '2026-10-12' },
      { testing_no: 6302, testing_name: '[필수예제] 11-2 Eleven Two', apply_date: '2026-10-12' },
      { testing_no: 6303, testing_name: '[필수예제] 4-5-1 Four Five One', apply_date: '2026-10-12' },
      { testing_no: 6304, testing_name: '[필수예제] 14-5 Fourteen Five', apply_date: '2026-10-12' },
      { testing_no: 6305, testing_name: '3 name', apply_date: '2026-10-12' },
      { testing_no: 6306, testing_name: '3월 모의고사', apply_date: '2026-10-12' },
      { testing_no: 6307, testing_name: '4-1~4-3 Range Unit', apply_date: '2026-10-12' },
      { testing_no: 6308, testing_name: 'Unreadable Review', apply_date: '2026-10-12' },
    ];
    const { run, storeDir, noteReads } = at(NOW, rows);

    const by1 = await run(['textbook-results', '77001', '--unit', '1']);
    expect(by1.json.data).toMatchObject({ sectionsState: 'filtered_out', sectionsTotal: 0, unitUnreadable: 2 });
    expect(by1.json.data.sectionsHint).toContain('2');
    expect(by1.json.data.sectionsHint).toContain('no readable unit code');
    const receipt = await run(['textbook-results', '77001', '--unit', '1', '--out', join(storeDir, 'unit-1.json')]);
    expect(receipt.json.data).toMatchObject({ sections: 0, sectionsTotal: 0, unitUnreadable: 2 });

    const by45 = await run(['textbook-results', '77001', '--unit', '4-5']);
    expect(by45.json.data.sections.map((s: { sourceTitle: string }) => s.sourceTitle)).toEqual(['[필수예제] 4-5-1 Four Five One']);
    expect(by45.json.data.unitUnreadable).toBe(2);
    expect(by45.json.data.sectionsHint).toContain('2');

    const by3 = await run(['textbook-results', '77001', '--unit', '3']);
    expect(by3.json.data.sections.map((s: { sourceTitle: string }) => s.sourceTitle)).toEqual(['3 name']);
    expect(by3.json.data.unitUnreadable).toBe(2);

    const by42 = await run(['textbook-results', '77001', '--unit', '4-2']);
    expect(by42.json.data.sections.map((s: { sourceTitle: string }) => s.sourceTitle)).toEqual(['4-1~4-3 Range Unit']);

    const by4 = await run(['textbook-results', '77001', '--unit', '4']);
    expect(by4.json.data.sections.map((s: { sourceTitle: string }) => s.sourceTitle)).toEqual([
      '[필수예제] 4-5-1 Four Five One',
      '4-1~4-3 Range Unit',
    ]);

    // A stale v3 cache entry must never be served.
    const v3Cache = new AcademyReadCache({ storeDir, now: () => Date.parse(NOW) });
    const v3Scope = '77001::::2::base';
    v3Cache.putEnvelope({
      cacheKey: `textbook_results:v3:${v3Scope}`,
      tier: 'tier1_watermark',
      entityKind: 'section_attempt',
      scopeKey: v3Scope,
      payload: { sections: [{ sourceTitle: 'STALE V3' }], sectionsState: 'listed', sectionsTotal: 1, sectionsHint: null },
      watermarkValue: '2026-10-15',
    });
    v3Cache.close();
    const before = noteReads();
    const by2 = await run(['textbook-results', '77001', '--unit', '2']);
    expect(noteReads()).toBe(before + 1);
    expect(by2.json.cache.hit).toBe(false);
    expect(by2.json.data.sections.map((s: { sourceTitle: string }) => s.sourceTitle)).toEqual(['[필수예제] 2-1 Two One']);
  });

  test('toRefusal maps test_pool_selector_default_unqualified to parser_drift', () => {
    const refusal = toRefusal(new Error('test_pool_selector_default_unqualified'), ['item-bank']);
    expect(refusal.causeClass).toBe('parser_drift');
    expect(refusal.reasonCode).toBe('test_pool_selector_default_unqualified');
  });

  test('textbook-results: no selected book is book_not_selected and names nothing of the student', async () => {
    const { run, noteReads } = at(NOW);
    const r = await run(['textbook-results', '77001', '--book', 'Absent Book']);
    expect(noteReads()).toBe(0);
    expect(r.json.data).toMatchObject({ sectionsState: 'book_not_selected', sectionsTotal: 0, sections: [] });
    for (const part of ['--course-key', '--book-no', '--book ']) expect(r.json.data.sectionsHint).toContain(part);
    expect(r.json.data.sectionsHint).not.toMatch(/77001|Student Alpha/);
  });

  test('textbook-results: a list of more than 20 says how many are not shown; --out carries the state', async () => {
    const rows = Array.from({ length: 23 }, (_, i) => ({
      testing_no: 6200 + i,
      testing_name: `[필수예제] 4-5 Synthetic Section ${i}`,
      apply_date: '2026-10-12',
    }));
    const { run, storeDir } = at(NOW, rows);
    const r = await run(['textbook-results', '77001']);
    expect(r.json.data).toMatchObject({ sectionsState: 'listed', sectionsTotal: 23 });
    expect(r.json.data.sections).toHaveLength(20);
    expect(r.json.data.sectionsHint).toContain('3 of 23');
    expect(r.json.data.sectionsHint).toContain('--unit');
    const receipt = await run(['textbook-results', '77001', '--out', join(storeDir, 'tb.json')]);
    expect(receipt.json.data).toMatchObject({ sections: 20, sectionsState: 'listed', sectionsTotal: 23 });
  });

  // spec: specs/edu-ops/cli-and-cache.md#R6
  test('textbook-results: a cached answer is served for 10 minutes, then read live again on the same day', async () => {
    const { run, noteReads, setNow } = at('2026-10-15T01:00:00Z');
    await run(['textbook-results', '77001']);
    setNow('2026-10-15T01:09:00Z');
    const soon = await run(['textbook-results', '77001']);
    expect(soon.json.cache).toMatchObject({ hit: true, lmsCalls: 0, watermark: '2026-10-15' });
    expect(soon.json.data.sectionsHint).toBeNull();
    expect(noteReads()).toBe(1);
    setNow('2026-10-15T01:11:00Z');
    const later = await run(['textbook-results', '77001']);
    expect(later.json.cache).toMatchObject({ hit: false, source: 'lms_live', watermark: '2026-10-15' });
    expect(noteReads()).toBe(2);
  });

  test("textbook-results --cache-only serves yesterday's answer and says its date", async () => {
    const { run, requests, setNow } = at(NOW, []);
    await run(['textbook-results', '77001']);
    setNow('2026-10-16T01:00:00Z');
    const before = requests.length;
    const r = await run(['textbook-results', '77001', '--cache-only']);
    expect(r.exit).toBe(EXIT_OK);
    expect(requests.length).toBe(before);
    expect(r.json.cache).toMatchObject({ hit: true, watermark: '2026-10-15' });
    expect(r.json.data.sectionsHint).toContain('2026-10-15');
    // the hint of the empty list is kept beside the date
    expect(r.json.data.sectionsHint).toContain('edu-ops assessments <student>');
  });

  test('catalog --book --unit answers the pinned table of contents beside the PDF entries', async () => {
    const { run } = at(NOW);
    const r = await run(['catalog', '--book', '가우스 5-1-2', '--unit', '4']);
    expect(r.exit).toBe(EXIT_OK);
    expect(r.json.data.toc).toMatchObject({ status: 'observed', matchCount: 1 });
    expect(r.json.data.toc.records[0]).toMatchObject({ book: '가우스 5-1-2', unitFilter: { unit: '4', chapter: '4' } });
    expect(r.json.data.entries).toEqual([]);
    expect(r.json.data.pdfList).toBeUndefined();
    const plain = await run(['catalog', '--query', 'Synthetic']);
    expect(plain.json.data.entries).toHaveLength(2);
    expect(plain.json.data.toc).toBeUndefined();
  });

  test('catalog --book of a book not in the pinned file answers not_found with suggestions', async () => {
    const { run } = at(NOW);
    const r = await run(['catalog', '--book', 'Synthetic Math 1']);
    expect(r.exit).toBe(EXIT_OK);
    expect(r.json.data.toc).toMatchObject({ status: 'not_found', book: 'Synthetic Math 1', suggestions: [] });
    expect(r.json.data.entries).toHaveLength(2);
  });

  test('catalog --cache-only with an empty cache answers toc and says the PDF list is not cached', async () => {
    const { run, requests } = at(NOW);
    const r = await run(['catalog', '--book', '가우스 5-1-2', '--cache-only']);
    expect(r.exit).toBe(EXIT_OK);
    expect(requests).toHaveLength(0);
    expect(r.json.data.toc.status).toBe('observed');
    expect(r.json.data).toMatchObject({ entries: [], pdfList: 'not_cached' });
    expect(r.json.data.totalMatched).toBeUndefined();
    expect(r.json.cache).toMatchObject({ hit: false, lmsCalls: 0, watermark: null });
    const noBook = await run(['catalog', '--cache-only']);
    expect(noBook.exit).toBe(EXIT_REFUSED);
    expect(noBook.json.reasonCode).toBe('cache_miss');
  });

  test('catalog --unit without --book is refused, as is a unit that is no unit code', async () => {
    const { run, requests } = at(NOW);
    const alone = await run(['catalog', '--unit', '4']);
    expect(alone.exit).toBe(EXIT_REFUSED);
    expect(alone.json).toMatchObject({ causeClass: 'invalid_input', reasonCode: 'unit_requires_book', checked: ['unit'] });
    const bad = await run(['catalog', '--book', '가우스 5-1-2', '--unit', '(']);
    expect(bad.exit).toBe(EXIT_REFUSED);
    expect(bad.json.reasonCode).toBe('unit_code_invalid');
    expect(requests).toHaveLength(0);
  });

  test('assessments --type new_diag is refused by name instead of listing other papers', async () => {
    const { run, requests } = at(NOW);
    const r = await run(['assessments', '77001', '--type', 'new_diag']);
    expect(r.exit).toBe(EXIT_REFUSED);
    expect(r.json).toMatchObject({ causeClass: 'invalid_input', reasonCode: 'assessment_type_not_readable', checked: ['type'] });
    expect(r.json.nextAction).toContain('No edu-ops command lists');
    expect(requests).toHaveLength(0);
    const help = await runCli(['assessments', '--help']);
    expect(help.stdout).not.toMatch(/new_?diag/i);
  });
});

// spec: specs/edu-ops/cli-and-cache.md#R6
describe('edu_ops_r6 assessments never passes a partial cache off as the whole answer', () => {
  const exam = (testingNo: string, day: string) => ({
    ass_no: '1001',
    test_gubun: '1161',
    p_no: '4001',
    testing_no: testingNo,
    testing_name: `Synthetic Exam ${testingNo}`,
    apply_date: day,
    score: 80,
    questions: 20,
  });
  const setup = (iso: string) => {
    const storeDir = makeTempStore();
    const lms = [exam('6001', '2026-10-05'), exam('6004', '2026-10-12')];
    const windows: Array<[string, string]> = [];
    const { transport, requests } = createFakeLmsTransport({
      onAssessmentQuery(params) {
        const start = params.get('start_date')!;
        const end = params.get('end_date')!;
        windows.push([start, end]);
        return lms.filter((r) => r.apply_date >= start && r.apply_date <= end);
      },
    });
    let nowMs = Date.parse(iso);
    const o: CliRuntimeOverrides = {
      storeDir,
      principal: PRINCIPAL,
      credential: syntheticCredential,
      transport,
      now: () => nowMs,
    };
    const run = async (...extra: string[]) => {
      const res = await runCli(['assessments', '77001', ...extra, '--store-dir', storeDir], o);
      expect(res.exitCode).toBe(EXIT_OK);
      return JSON.parse(res.stdout);
    };
    const nos = (json: { data: { results: Array<{ testing_no: string }> } }) =>
      json.data.results.map((r) => r.testing_no);
    return { storeDir, lms, windows, requests, run, nos, setNow: (v: string) => { nowMs = Date.parse(v); } };
  };
  const MORNING = '2026-10-20T01:00:00Z'; // 10:00 in Seoul
  const RANGE = ['--since', '2026-10-01', '--end-date', '2026-10-20'];

  test('a test added later on the day of a read is found 11 minutes later', async () => {
    const { run, lms, windows, nos, setNow } = setup(MORNING);
    await run('--since', '2026-10-01');
    lms.push(exam('6009', '2026-10-20'));
    setNow('2026-10-20T01:11:00Z');
    const r = await run('--since', '2026-10-01');
    expect(nos(r)).toContain('6009');
    expect(windows[1]).toEqual(['2026-10-01', '2026-10-20']);
    expect(r.cache).toMatchObject({ hit: false, source: 'lms_live' });
  });

  test('a test added later on the day of a read is found on the next day', async () => {
    const { run, lms, nos, setNow } = setup(MORNING);
    await run(...RANGE);
    lms.push(exam('6009', '2026-10-20'));
    setNow('2026-10-21T01:00:00Z');
    expect(nos(await run(...RANGE))).toContain('6009');
  });

  test('a second read within 10 minutes makes no call; a range that ended before its read day stays answered', async () => {
    const { run, requests, setNow } = setup(MORNING);
    await run(...RANGE);
    const before = requests.length;
    setNow('2026-10-20T01:09:00Z');
    expect((await run(...RANGE)).cache).toMatchObject({ hit: true, lmsCalls: 0 });
    setNow('2026-10-23T01:00:00Z');
    const past = await run('--since', '2026-10-01', '--end-date', '2026-10-19');
    expect(past.cache).toMatchObject({ hit: true, lmsCalls: 0 });
    expect(past.data.incrementalDelta).toBeNull();
    expect(requests.length).toBe(before);
  });

  test('a read with an earlier --since asks the LMS for the whole range and finds the older attempt', async () => {
    const { run, windows, nos } = setup(MORNING);
    await run('--since', '2026-10-10', '--end-date', '2026-10-15');
    const r = await run('--since', '2026-10-01', '--end-date', '2026-10-15');
    expect(windows[1]).toEqual(['2026-10-01', '2026-10-15']);
    expect(nos(r)).toContain('6001');
  });

  test('a future --end-date does not hide the next day\'s test, and no watermark is later than today', async () => {
    const { run, lms, nos, setNow, storeDir } = setup(MORNING);
    await run('--since', '2026-10-01', '--end-date', '2026-10-30');
    const db = new Database(join(storeDir, 'edu-ops-cache.sqlite'));
    const marks = db.query("SELECT watermark_value FROM object_cache_watermark WHERE entity_kind = 'assessment_result'").all();
    db.close();
    expect(marks).toEqual([{ watermark_value: '2026-10-20' }]);
    lms.push(exam('6009', '2026-10-21'));
    setNow('2026-10-21T01:00:00Z');
    expect(nos(await run('--since', '2026-10-01', '--end-date', '2026-10-30'))).toContain('6009');
  });

  test('a later read of the next days does not vouch for the unsettled day of an earlier read', async () => {
    const { run, lms, nos, windows, setNow } = setup(MORNING);
    await run(...RANGE);
    lms.push(exam('6009', '2026-10-20'));
    setNow('2026-10-22T01:00:00Z');
    await run('--since', '2026-10-21', '--end-date', '2026-10-22');
    const r = await run('--since', '2026-10-01', '--end-date', '2026-10-22');
    expect(windows).toHaveLength(3);
    expect(nos(r)).toContain('6009');
  });

  test('touching or overlapping reads join into one kept range', async () => {
    const { run, requests, setNow } = setup(MORNING);
    await run('--since', '2026-10-01', '--end-date', '2026-10-09');
    await run('--since', '2026-10-10', '--end-date', '2026-10-15');
    const before = requests.length;
    setNow('2026-10-22T01:00:00Z');
    expect((await run('--since', '2026-10-01', '--end-date', '2026-10-15')).cache.lmsCalls).toBe(0);
    expect(requests.length).toBe(before);
  });

  test('--cache-only answers from what is stored and names the range covered and when it was read', async () => {
    const { run, requests, nos, setNow } = setup(MORNING);
    await run('--since', '2026-10-10', '--end-date', '2026-10-20');
    const before = requests.length;
    setNow('2026-10-21T01:00:00Z');
    const r = await run('--since', '2026-10-01', '--end-date', '2026-10-21', '--cache-only');
    expect(nos(r)).toContain('6004');
    expect(r.data.coverage).toEqual({ startDate: '2026-10-10', endDate: '2026-10-20', readAt: '2026-10-20T01:00:00.000Z' });
    expect(r.cache).toMatchObject({ hit: true, lmsCalls: 0, watermark: '2026-10-20', stale: true });
    const inside = await run('--since', '2026-10-10', '--end-date', '2026-10-19', '--cache-only');
    expect(inside.cache.stale).toBeUndefined();
    expect(requests.length).toBe(before);
  });

  test('a store that holds a watermark but no kept range counts as nothing read', async () => {
    const { run, windows, storeDir } = setup(MORNING);
    await run(...RANGE);
    const db = new Database(join(storeDir, 'edu-ops-cache.sqlite'));
    db.run("DELETE FROM cache_payload_envelope WHERE cache_key LIKE 'assessment_coverage:%'");
    db.close();
    expect((await run(...RANGE, '--cache-only')).data.coverage).toBeNull();
    await run(...RANGE);
    expect(windows).toHaveLength(2);
  });
});

// spec: specs/edu-ops/cli-and-cache.md#R6
describe("student, brief, dailyrecord get, cism get and alimtalk list never pass an old copy off as today's", () => {
  const NOW = '2026-10-15T01:00:00Z'; // 10:00 in Seoul
  const setup = (iso = NOW) => {
    const storeDir = makeTempStore();
    const alimtalk: FakeDispatch[] = [{ key: '500001', day: '2026-10-15' }];
    const roster = [{ user_key: '77001', user_name: 'Student Alpha' }, { user_key: '77002', user_name: 'Student Beta' }];
    const { transport, requests } = createFakeLmsTransport({ alimtalkRows: () => alimtalk, roster: () => roster });
    let nowIso = iso;
    const o: CliRuntimeOverrides = {
      storeDir,
      principal: PRINCIPAL,
      credential: syntheticCredential,
      transport,
      expectedPagePins: INVENTED_PAGE_PINS,
      now: () => Date.parse(nowIso),
      lesson: { ledgerPath: null, reprintRoot: null },
    };
    const run = async (...argv: string[]) => {
      const res = await runCli([...argv, '--store-dir', storeDir], o);
      return { exit: res.exitCode, ...JSON.parse(res.stdout) };
    };
    const sql = (statement: string) => {
      const db = new Database(join(storeDir, 'edu-ops-cache.sqlite'));
      db.run(statement);
      db.close();
    };
    return { storeDir, alimtalk, roster, requests, run, sql, setNow: (v: string) => { nowIso = v; } };
  };
  const LIVE = { hit: false, source: 'lms_live' };
  const COPY = { hit: true, source: 'local_cache', lmsCalls: 0 };

  const SINGLE: Array<[string, string[]]> = [
    ['student list', ['student', 'list']],
    ['student show', ['student', 'show', '77001']],
    ['cism get --date', ['cism', 'get', '--date', '2026-10-15', '--teacher', '99002']],
    ['cism get --month', ['cism', 'get', '--month', '2026-10', '--teacher', '99002']],
    ['dailyrecord get of today', ['dailyrecord', 'get', '77001', '--date', '2026-10-15']],
    ['alimtalk list', ['alimtalk', 'list', '77001']],
  ];
  for (const [name, argv] of SINGLE) {
    test(`${name}: a copy younger than 10 minutes answers with its read time, an older one is read again`, async () => {
      const { run, setNow, requests } = setup();
      expect((await run(...argv)).cache).toMatchObject(LIVE);
      const before = requests.length;
      setNow('2026-10-15T01:09:00Z');
      const young = await run(...argv);
      expect(young.cache).toMatchObject(COPY);
      expect(young.cache.stale ?? false).toBe(false);
      expect(young.data.observedAt).toBe('2026-10-15T01:00:00.000Z');
      expect(young.data.cacheHint).toBeUndefined();
      expect(requests.length).toBe(before);
      setNow('2026-10-15T01:10:00Z');
      const old = await run(...argv);
      expect(old.cache).toMatchObject(LIVE);
      expect(old.data.observedAt).toBe('2026-10-15T01:10:00.000Z');
    });

    test(`${name}: --cache-only gives an old copy with its time and says it is not today's`, async () => {
      const { run, setNow, requests } = setup();
      await run(...argv);
      const before = requests.length;
      setNow('2026-10-15T03:00:00Z');
      const sameDay = await run(...argv, '--cache-only');
      expect(sameDay.data.cacheHint).toContain('2026-10-15 10:00');
      expect(sameDay.data.cacheHint).toContain('not the present state');
      setNow('2026-10-17T01:00:00Z');
      const r = await run(...argv, '--cache-only');
      expect(r.exit).toBe(EXIT_OK);
      expect(r.cache).toMatchObject({ ...COPY, stale: true });
      expect(r.data.observedAt).toBe('2026-10-15T01:00:00.000Z');
      expect(r.data.cacheHint).toContain('2026-10-15 10:00');
      expect(r.data.cacheHint).toContain("not today's");
      expect(r.data.cacheHint).not.toMatch(/77001|Student Alpha/);
      expect(requests.length).toBe(before);
    });
  }

  test("dailyrecord get of yesterday: a copy read yesterday at noon is read again, one read today answers all day", async () => {
    const { run, setNow, requests } = setup('2026-10-14T03:00:00Z'); // 12:00 in Seoul on the record's own day
    const argv = ['dailyrecord', 'get', '77001', '--date', '2026-10-14'];
    await run(...argv);
    setNow('2026-10-15T01:00:00Z');
    expect((await run(...argv)).cache).toMatchObject(LIVE);
    const before = requests.length;
    setNow('2026-10-15T09:00:00Z');
    const later = await run(...argv);
    expect(later.cache).toMatchObject({ ...COPY, stale: false });
    expect(later.data.observedAt).toBe('2026-10-15T01:00:00.000Z');
    setNow('2026-10-20T01:00:00Z');
    expect((await run(...argv)).cache).toMatchObject(COPY);
    expect(requests.length).toBe(before);
  });

  test('dailyrecord get --dates: the last asked day decides, and --for-write and --fresh always read', async () => {
    const { run, setNow } = setup();
    const argv = ['dailyrecord', 'get', '77001', '--dates', '2026-10-13,2026-10-15'];
    await run(...argv);
    setNow('2026-10-16T01:00:00Z');
    expect((await run(...argv)).cache).toMatchObject(LIVE);
    expect((await run(...argv, '--for-write')).cache).toMatchObject(LIVE);
    expect((await run(...argv, '--fresh')).cache).toMatchObject(LIVE);
  });

  test('a midnight in Seoul between read and question', async () => {
    const { run, setNow } = setup('2026-10-15T14:55:00Z'); // 23:55 in Seoul
    const record = ['dailyrecord', 'get', '77001', '--date', '2026-10-15'];
    await run(...record);
    await run('alimtalk', 'list', '77001', '--since', '2026-10-10');
    setNow('2026-10-15T15:03:00Z'); // 00:03 on 2026-10-16, eight minutes later
    expect((await run(...record)).cache).toMatchObject(COPY);
    expect((await run('dailyrecord', 'get', '77001')).data.dates).toEqual(['2026-10-16']);
    // the new day was not read yet, however young the copy is
    expect((await run('alimtalk', 'list', '77001', '--since', '2026-10-10')).cache).toMatchObject(LIVE);
    setNow('2026-10-15T15:06:00Z'); // eleven minutes: read before its day had ended
    expect((await run(...record)).cache).toMatchObject(LIVE);
    setNow('2026-10-16T03:00:00Z');
    expect((await run(...record)).cache).toMatchObject(COPY);
  });

  const nos = (r: { data: { rows: Array<{ alim_key: string }> } }) => r.data.rows.map((x) => x.alim_key).sort();

  test('alimtalk list: days before the first read day are read live; days ended before the read stay answered', async () => {
    const { run, setNow, requests, alimtalk } = setup();
    alimtalk.push({ key: '500000', day: '2026-10-12' });
    const first = await run('alimtalk', 'list', '77001', '--since', '2026-10-10');
    expect(first.data.coverage).toEqual({ startDate: '2026-10-10', endDate: '2026-10-15', readAt: '2026-10-15T01:00:00.000Z' });
    expect((await run('alimtalk', 'list', '77001', '--since', '2026-10-01')).cache).toMatchObject(LIVE);
    const before = requests.length;
    setNow('2026-10-20T01:00:00Z');
    const past = await run('alimtalk', 'list', '77001', '--since', '2026-10-01', '--end-date', '2026-10-14');
    expect(past.cache).toMatchObject(COPY);
    expect(nos(past)).toEqual(['500000']);
    expect(requests.length).toBe(before);
    expect((await run('alimtalk', 'list', '77001', '--since', '2026-10-01', '--end-date', '2026-10-15')).cache).toMatchObject(LIVE);
  });

  test("alimtalk list: a read with a future end does not hide the next day's dispatch, and no watermark is later than today", async () => {
    const { run, setNow, storeDir, alimtalk } = setup();
    const argv = ['alimtalk', 'list', '77001', '--since', '2026-10-10', '--end-date', '2026-10-30'];
    await run(...argv);
    const db = new Database(join(storeDir, 'edu-ops-cache.sqlite'));
    const marks = db.query("SELECT watermark_value FROM object_cache_watermark WHERE entity_kind = 'alimtalk_dispatch'").all();
    db.close();
    expect(marks).toEqual([{ watermark_value: '2026-10-15' }]);
    alimtalk.push({ key: '500002', day: '2026-10-16' });
    setNow('2026-10-16T01:00:00Z');
    expect(nos(await run('alimtalk', 'list', '77001', '--since', '2026-10-10'))).toContain('500002');
  });

  test('alimtalk list: a stored watermark after today, or without a kept range, never answers', async () => {
    const { run, sql } = setup();
    const argv = ['alimtalk', 'list', '77001', '--since', '2026-10-10'];
    await run(...argv);
    sql("UPDATE object_cache_watermark SET watermark_value = '2026-12-31' WHERE entity_kind = 'alimtalk_dispatch'");
    sql("DELETE FROM cache_payload_envelope WHERE cache_key LIKE 'alimtalk_coverage:%'");
    // no kept range: nothing says whose the stored rows are
    expect((await run(...argv, '--cache-only')).reasonCode).toBe('cache_miss');
    const everyone = await run('alimtalk', 'list', '--cache-only');
    expect(everyone.data.coverage).toBeNull();
    expect(everyone.cache).toMatchObject({ hit: true, stale: true });
    expect((await run(...argv)).cache).toMatchObject(LIVE);
  });

  test('alimtalk list: a read for another student relabels the stored rows, so the first student is read again', async () => {
    const { run } = setup();
    const argv = ['alimtalk', 'list', '77001', '--since', '2026-10-10'];
    const first = nos(await run(...argv));
    await run('alimtalk', 'list', '77002', '--since', '2026-10-10');
    const again = await run(...argv);
    expect(again.cache).toMatchObject(LIVE);
    expect(nos(again)).toEqual(first);
  });

  // One page, two students: the name cell alone says whose a dispatch is.
  const TWO: FakeDispatch[] = [
    { key: '500001', day: '2026-10-15', name: 'Student Beta' },
    { key: '500002', day: '2026-10-14', name: ' Student\u00a0 Alpha ' },
  ];
  const stored = (storeDir: string) => {
    const db = new Database(join(storeDir, 'edu-ops-cache.sqlite'));
    const rows = db.query('SELECT alim_key, student_id, report_seq FROM object_alimtalk_dispatch ORDER BY alim_key').all();
    const all = JSON.stringify(['object_alimtalk_dispatch', 'cache_payload_envelope', 'object_cache_watermark'].map((t) => db.query(`SELECT * FROM ${t}`).all()));
    db.close();
    const spool = join(storeDir, 'spool', 'alimtalk_dispatch');
    const files = readdirSync(spool);
    return { rows, text: all + files.map((f) => readFileSync(join(spool, f), 'utf8')).join('') };
  };
  /** The rows, spool and kept range as the versions before stored them: every row of the page under the asked student. */
  const storeOfBefore = (storeDir: string, at: string) => {
    const cache = new AcademyReadCache({ storeDir, now: () => Date.parse(at) });
    const row = (alim_key: string, report_seq: string | null) => ({
      alim_key, student_id: '77001', report_seq, report_date: '2026-10-14', is_reserve: false, sent_datetime: '2026-10-14 18:00', status: 'sent', template_kind: null, teacher_id: '99001',
    });
    const rows = [row('500001', null), row('900001', null)];
    cache.upsertAlimtalkDispatches([...rows, row('500009', '6601')]); // the last by our own send
    cache.commitSpoolAndWatermark({ source: 'alimtalk_dispatch', scopeKey: '77001|99001', partitionName: 'alimtalk_77001', watermarkValue: '2026-10-15', records: rows });
    cache.putEnvelope({ cacheKey: 'alimtalk_coverage:v1:77001|99001', tier: 'tier1_watermark', entityKind: 'alimtalk_dispatch', scopeKey: '77001|99001', payload: { from: '2026-10-10', to: '2026-10-15', readAtMs: Date.parse(at) } });
    cache.close();
  };

  for (const [how, selector] of [['key', ['77001']], ['name', ['Student Alpha']], ['--student-name', ['--student-name', 'Student Alpha']]] as const) {
    test(`alimtalk list by ${how}: only the dispatches whose name cell is the student's, live, stored and in brief`, async () => {
      const { run, alimtalk, storeDir } = setup();
      alimtalk.splice(0, 1, ...TWO);
      const live = await run('alimtalk', 'list', ...selector);
      const s = stored(storeDir);
      expect(live.cache).toMatchObject(LIVE);
      expect(nos(live)).toEqual(['500002']);
      expect(live.data.totalCount).toBe(1);
      expect(live.data.unassignedRows).toBeUndefined();
      const copy = await run('alimtalk', 'list', '77001');
      expect(copy.cache).toMatchObject(COPY);
      expect(nos(copy)).toEqual(['500002']);
      expect((await run('brief', '77001')).data.cacheBrief).toMatchObject({ alimtalk_count: 1, latest_alimtalk_date: '2026-10-14' });
      expect(s.rows).toEqual([
        { alim_key: '500001', student_id: '0', report_seq: null },
        { alim_key: '500002', student_id: '77001', report_seq: null },
      ]);
      expect(JSON.stringify([live, copy]) + s.text).not.toMatch(/Student|Alpha|Beta/);
    });
  }

  test('alimtalk list: a student without a dispatch gets no row, and everyone\'s list stays whole', async () => {
    const { run, alimtalk, setNow } = setup();
    alimtalk.splice(0, 1, TWO[0]!);
    const none = await run('alimtalk', 'list', '77001');
    expect(none.data).toMatchObject({ rows: [], totalCount: 0 });
    setNow('2026-10-15T01:01:00Z');
    const all = await run('alimtalk', 'list');
    expect(nos(all)).toEqual(['500001']);
    expect(all.data.rows[0].student_id).toBe('0');
    expect((await run('alimtalk', 'list')).cache).toMatchObject(COPY);
  });

  test('alimtalk list: two students of one name are refused by key and by name, and nothing is stored or read', async () => {
    const { run, roster, requests } = setup();
    roster.push({ user_key: '77003', user_name: 'Student  Alpha' });
    for (const who of ['77001', 'Student Alpha']) {
      const r = await run('alimtalk', 'list', who);
      expect(r.exit).toBe(EXIT_REFUSED);
      expect(r.reasonCode).toBe('student_name_ambiguous');
      expect(JSON.stringify(r)).not.toMatch(/Alpha/);
    }
    expect(requests.filter((r) => r.path.endsWith('AlimtalkServlet'))).toHaveLength(0);
    // sync goes on with its other parts and says which one it could not read
    const sync = await run('sync', '--tier', '1', '--student', '77001');
    expect(sync.exit).toBe(EXIT_OK);
    expect(sync.data.synced).not.toContain('tier1:alimtalk_dispatch:77001');
    expect(sync.data.notSynced).toEqual(['tier1:alimtalk_dispatch:77001:student_name_ambiguous']);
  });

  test('alimtalk list: a key whose name no roster gives is refused, never answered with an empty list', async () => {
    const { run } = setup();
    expect((await run('alimtalk', 'list', '77009')).reasonCode).toBe('student_name_unresolved');
    // with a name the LMS must give the same key for it
    expect((await run('alimtalk', 'list', '77009', '--student-name', 'Student Gamma')).exit).toBe(EXIT_OK);
    expect((await run('alimtalk', 'list', '77008', '--student-name', 'Student Gamma')).reasonCode).toBe('student_key_name_conflict');
  });

  test('alimtalk list: a name with --cache-only is refused, for the store holds no name', async () => {
    const { run } = setup();
    await run('alimtalk', 'list');
    expect((await run('alimtalk', 'list', 'Student Alpha', '--cache-only')).reasonCode).toBe('cache_miss');
  });

  test('alimtalk list: rows without a readable name are counted for the asked days, live and stored, never assigned', async () => {
    const { run, alimtalk } = setup();
    alimtalk.push({ key: '500002', day: '2026-10-14', name: null }, { key: '500003', day: '2026-10-13', name: 'St***' }, { key: '500004', day: '2026-10-01', name: null });
    const argv = ['alimtalk', 'list', '77001', '--since', '2026-10-10'];
    const live = await run(...argv);
    const copy = await run(...argv);
    expect(copy.cache).toMatchObject(COPY);
    for (const r of [live, copy]) {
      expect(nos(r)).toEqual(['500001']);
      expect(r.data.unassignedRows).toBe(2);
    }
    expect((await run('alimtalk', 'list')).data.unassignedRows).toBeUndefined();
  });

  test('alimtalk list and brief: rows stored under a wrong key before do not answer, and one read corrects them', async () => {
    const { run, alimtalk, storeDir } = setup();
    alimtalk.splice(0, 1, ...TWO);
    storeOfBefore(storeDir, NOW);
    // offline only the row of our own send is certain
    expect(nos(await run('alimtalk', 'list', '77001', '--cache-only'))).toEqual(['500009']);
    expect((await run('brief', '77001', '--cache-only')).data.cacheBrief.alimtalk_count).toBe(1);
    const live = await run('alimtalk', 'list', '77001', '--since', '2026-10-10');
    expect(live.cache).toMatchObject(LIVE);
    expect(nos(live)).toEqual(['500002']);
    const s = stored(storeDir);
    expect(s.rows).toEqual([
      { alim_key: '500001', student_id: '0', report_seq: null },
      { alim_key: '500002', student_id: '77001', report_seq: null },
      { alim_key: '500009', student_id: '77001', report_seq: '6601' },
    ]);
  });

  test('alimtalk list: a new dispatch shifts the rows without a key, and the stored rows follow the page', async () => {
    const { run, alimtalk, setNow, storeDir } = setup();
    alimtalk.splice(0, 1, { key: null, day: '2026-10-14', name: 'Student Alpha' }, { key: null, day: '2026-10-13', name: 'Student Beta' });
    await run('alimtalk', 'list', '77001', '--since', '2026-10-10');
    setNow('2026-10-15T02:00:00Z');
    alimtalk.unshift({ key: null, day: '2026-10-15', name: 'Student Beta' });
    alimtalk.pop();
    const live = await run('alimtalk', 'list', '77001', '--since', '2026-10-10');
    const copy = await run('alimtalk', 'list', '77001', '--since', '2026-10-10');
    expect(copy.cache).toMatchObject(COPY);
    for (const r of [live, copy]) expect(r.data.rows.map((x: { report_date: string }) => x.report_date)).toEqual(['2026-10-14']);
    alimtalk.splice(0, 2); // a shorter page leaves no row of the longer one behind
    setNow('2026-10-15T03:00:00Z');
    await run('alimtalk', 'list', '77001', '--since', '2026-10-10');
    expect(stored(storeDir).rows).toEqual([]);
  });

  test('alimtalk list: the row of our own send keeps its student and report_seq when the page lists it', async () => {
    const { run, alimtalk, storeDir } = setup();
    storeOfBefore(storeDir, NOW);
    alimtalk.splice(0, 1, { key: '500009', day: '2026-10-14', name: 'Student Alpha', reserved: true });
    await run('alimtalk', 'list', '77002');
    expect(stored(storeDir).rows).toEqual([{ alim_key: '500009', student_id: '77001', report_seq: '6601' }]);
    const cache = new AcademyReadCache({ storeDir });
    expect(cache.sqlAlimtalkDedupCheck('77001', '2026-10-14', '6601')).toMatchObject([{ status: 'scheduled', is_reserve: true }]);
    cache.close();
  });

  const readParts = async (run: ReturnType<typeof setup>['run']) => {
    for (const argv of [
      ['textbook-results', '77001'],
      ['assessments', '77001', '--since', '2026-09-16', '--items'],
      ['dailyrecord', 'get', '77001'],
      ['alimtalk', 'list', '77001'],
      ['prestudy', '77001'],
    ]) expect((await run(...argv)).exit).toBe(EXIT_OK);
  };

  test('brief: the local path answers while every part is current, with the time of each part', async () => {
    const { run, setNow, requests } = setup();
    await readParts(run);
    const before = requests.length;
    setNow('2026-10-15T01:09:00Z');
    const r = await run('brief', '77001');
    expect(r.cache).toMatchObject({ ...COPY, stale: false });
    expect(Object.keys(r.data.partsReadAt).sort()).toEqual(
      ['alimtalk', 'assessments', 'books', 'lessonRecords', 'prestudy', 'sections', 'wrongItems'],
    );
    for (const at of Object.values(r.data.partsReadAt)) expect(Date.parse(at as string)).toBe(Date.parse(NOW));
    expect(r.data.observedAt).toBe('2026-10-15T01:00:00.000Z');
    expect(r.data.cacheHint).toBeUndefined();
    expect(requests.length).toBe(before);
  });

  test('brief: one old part, or one whose age the store cannot tell, takes the live path', async () => {
    const { run, setNow, sql } = setup();
    await readParts(run);
    setNow('2026-10-15T01:11:00Z');
    const old = await run('brief', '77001');
    expect(old.cache).toMatchObject(LIVE);
    expect(old.data.observedAt).toBe('2026-10-15T01:11:00.000Z');
    // counts the live path does not read keep the time they are from
    expect(Date.parse(old.data.partsReadAt.books)).toBe(Date.parse(NOW));
    expect(Date.parse(old.data.partsReadAt.assessments)).toBe(Date.parse('2026-10-15T01:11:00Z'));
    await readParts(run);
    expect((await run('brief', '77001')).cache.hit).toBe(true);
    sql("DELETE FROM object_registered_book");
    const unknown = await run('brief', '77001');
    expect(unknown.cache.hit).toBe(false);
    expect(unknown.data.partsReadAt.books).toBeNull();
    // every read of the live path was young itself: no request, and not the present time
    expect(unknown.cache.lmsCalls).toBe(0);
  });

  test('brief: a live path answered from young copies carries their time, not the present one', async () => {
    const { run, setNow } = setup();
    await run('brief', '77001');
    setNow('2026-10-15T01:05:00Z');
    const r = await run('brief', '77001');
    expect(r.cache.lmsCalls).toBe(0);
    expect(r.data.observedAt).toBe('2026-10-15T01:00:00.000Z');
  });

  test("brief --cache-only gives old parts with their times and says they are not today's", async () => {
    const { run, setNow, requests } = setup();
    await readParts(run);
    const before = requests.length;
    setNow('2026-10-17T01:00:00Z');
    const r = await run('brief', '77001', '--cache-only');
    expect(r.cache).toMatchObject({ ...COPY, stale: true });
    expect(Date.parse(r.data.partsReadAt.prestudy)).toBe(Date.parse(NOW));
    expect(r.data.cacheHint).toContain('2026-10-15 10:00');
    expect(r.data.cacheHint).toContain("not today's");
    expect(requests.length).toBe(before);
  });

  test('lesson plan --cache-only names an old DailyRecord copy as unavailable instead of using it', async () => {
    const { run, setNow } = setup();
    await run('assessments', '77001', '--items');
    await run('dailyrecord', 'get', '77001', '--date', '2026-10-15');
    await run('dailyrecord', 'get', '77001', '--date', '2026-10-14');
    setNow('2026-10-15T03:00:00Z');
    const r = await run('lesson', 'plan', '77001', '--date', '2026-10-15', '--cache-only');
    expect(JSON.stringify(r)).toContain('dailyrecord:cache_stale_or_missing');
  });

  test('lesson plan: a lesson before stored on its own day is read again; --cache-only gives it and names it as old', async () => {
    const { run, setNow, sql } = setup('2026-10-14T03:00:00Z'); // noon of the lesson day
    await run('dailyrecord', 'get', '77001', '--date', '2026-10-14');
    sql("UPDATE object_lesson_record SET homework = 'before the teacher finished', progress = 'x'");
    await run('assessments', '77001', '--items');
    setNow('2026-10-15T03:00:00Z');
    const plan = ['lesson', 'plan', '77001', '--date', '2026-10-15'];
    const offline = await run(...plan, '--cache-only');
    expect(offline.data.s0.previousLesson).toMatchObject({ homework: 'before the teacher finished', observedAt: '2026-10-14T03:00:00Z' });
    expect(JSON.stringify(offline.data.unavailable)).toContain('previousLesson:cache_stale_or_missing');
    const live = await run(...plan);
    expect(live.data.s0.previousLesson).toMatchObject({ date: '2026-10-14', source: 'dailyrecord_get' });
    expect(live.data.s0.previousLesson.homework).not.toBe('before the teacher finished');
    // read after its day had ended: the stored row answers
    const again = await run(...plan, '--cache-only');
    expect(again.data.s0.previousLesson).toMatchObject({ date: '2026-10-14', source: 'cache_tier1' });
    expect(JSON.stringify(again.data.unavailable ?? [])).not.toContain('previousLesson');
  });
});

describe('upsertAssessmentResults keeps a known day without freezing scores', () => {
  const baseRow = (over: Partial<Parameters<AcademyReadCache['upsertAssessmentResults']>[0][number]> = {}) => ({
    student_id: '77001',
    ass_no: '1001',
    test_gubun: '1161',
    testing_no: '6101',
    paper_no: '4101',
    paper_title: 'Synthetic Assessment 6101',
    taken_date: '2026-10-10',
    score: 80,
    correct_count: null,
    item_count: 20,
    wrong_ordinals: '2, 5',
    teacher_id: '99001',
    ...over,
  });

  test('known day and nullable metadata stay under an unknown reading, and a newer known day replaces them', () => {
    const cache = new AcademyReadCache({ storeDir: makeTempStore(), now: () => Date.parse('2026-10-20T01:00:00Z') });
    try {
      cache.upsertAssessmentResults([baseRow()]);
      const kept = cache.upsertAssessmentResults([
        baseRow({ taken_date: null, paper_no: null, test_gubun: null, item_count: null, score: 90, wrong_ordinals: '2' }),
      ]);
      expect(kept[0]).toMatchObject({
        taken_date: '2026-10-10',
        paper_no: '4101',
        test_gubun: '1161',
        item_count: 20,
        score: 90,
        wrong_ordinals: '2',
      });
      expect(cache.queryAssessmentResults('77001', '2026-10-01', '2026-10-31')).toMatchObject([
        { testing_no: '6101', taken_date: '2026-10-10', paper_no: '4101', test_gubun: '1161', item_count: 20, score: 90, wrong_ordinals: '2' },
      ]);

      cache.upsertAssessmentResults([
        baseRow({ taken_date: '2026-10-12', paper_no: '4102', test_gubun: '1260', item_count: 25, score: 75 }),
      ]);
      expect(cache.queryAssessmentResults('77001', '2026-10-01', '2026-10-31')).toMatchObject([
        { testing_no: '6101', taken_date: '2026-10-12', paper_no: '4102', test_gubun: '1260', item_count: 25, score: 75 },
      ]);
    } finally {
      cache.close();
    }
  });

  test('a row whose day was never known stays unknown and is still answered', () => {
    const cache = new AcademyReadCache({ storeDir: makeTempStore(), now: () => Date.parse('2026-10-20T01:00:00Z') });
    try {
      cache.upsertAssessmentResults([baseRow({ testing_no: '6102', taken_date: null, score: 70 })]);
      cache.upsertAssessmentResults([baseRow({ testing_no: '6102', taken_date: null, score: 85 })]);
      expect(cache.queryAssessmentResults('77001', '2026-10-01', '2026-10-31')).toMatchObject([
        { testing_no: '6102', taken_date: null, score: 85 },
      ]);
    } finally {
      cache.close();
    }
  });

  test('score, correct_count and wrong_ordinals of the newer reading always win, including null', () => {
    const cache = new AcademyReadCache({ storeDir: makeTempStore(), now: () => Date.parse('2026-10-20T01:00:00Z') });
    try {
      cache.upsertAssessmentResults([baseRow({ testing_no: '6103', score: 80, correct_count: 16, wrong_ordinals: '1, 2' })]);
      cache.upsertAssessmentResults([baseRow({ testing_no: '6103', taken_date: null, score: 95, correct_count: null, wrong_ordinals: '3' })]);
      expect(cache.queryAssessmentResults('77001', '2026-10-01', '2026-10-31')).toMatchObject([
        { testing_no: '6103', taken_date: '2026-10-10', score: 95, correct_count: null, wrong_ordinals: '3' },
      ]);
      const raw = new Database(cache.sqlitePath, { readonly: true });
      const storedRow = raw.query('SELECT score, correct_count, wrong_ordinals FROM object_assessment_result WHERE testing_no = ?').get('6103');
      raw.close();
      expect(storedRow).toEqual({ score: 95, correct_count: null, wrong_ordinals: '3' });
      cache.upsertAssessmentResults([baseRow({ testing_no: '6103', taken_date: null, score: null, correct_count: null, wrong_ordinals: null })]);
      expect(cache.queryAssessmentResults('77001', '2026-10-01', '2026-10-31')).toMatchObject([
        { testing_no: '6103', taken_date: '2026-10-10', score: null, correct_count: null, wrong_ordinals: null },
      ]);
    } finally {
      cache.close();
    }
  });

  test('a sitting whose items were read keeps day, count and wrong numbers in the table under a list reading of the same score', async () => {
    const storeDir = makeTempStore();
    let dropDate = false;
    const { transport } = createFakeLmsTransport({
      onAssessmentQuery: () => [{
        ass_no: '1001', test_gubun: '1161', p_no: '4104', testing_no: '6104', testing_name: 'Synthetic Assessment 6104',
        ...(dropDate ? {} : { apply_date: '2026-10-05' }), score: 80, questions: 20,
      }],
    });
    const o: CliRuntimeOverrides = { storeDir, principal: PRINCIPAL, credential: syntheticCredential, transport, now: () => Date.parse('2026-10-20T01:00:00Z') };
    const list = ['assessments', '77001', '--since', '2026-10-01', '--end-date', '2026-10-31', '--store-dir', storeDir];
    const stored = () => {
      const raw = new Database(join(storeDir, 'edu-ops-cache.sqlite'), { readonly: true });
      try {
        return raw.query('SELECT taken_date, score, correct_count, wrong_ordinals FROM object_assessment_result WHERE testing_no = ?').get('6104') as Record<string, unknown>;
      } finally {
        raw.close();
      }
    };
    expect((await runCli([...list, '--items'], o)).exitCode).toBe(EXIT_OK);
    const before = stored();
    expect(before).toMatchObject({ taken_date: '2026-10-05', score: 80 });
    expect(typeof before.correct_count).toBe('number');
    expect(typeof before.wrong_ordinals).toBe('string');
    dropDate = true;
    expect((await runCli([...list, '--fresh'], o)).exitCode).toBe(EXIT_OK);
    expect(stored()).toEqual(before);
  });

  test('case 3: a kept day outside the asked range stays preserved in SQLite and spool, and is omitted by queryAssessmentResults', async () => {
    const storeDir = makeTempStore();
    let dropDate = false;
    const { transport } = createFakeLmsTransport({
      onAssessmentQuery: () => [
        {
          ass_no: '1001',
          test_gubun: '1161',
          p_no: '4104',
          testing_no: '6104',
          testing_name: 'Synthetic Assessment 6104',
          ...(dropDate ? {} : { apply_date: '2026-09-15' }),
          score: dropDate ? 92 : 80,
          questions: 20,
        },
      ],
    });
    const o: CliRuntimeOverrides = { storeDir, principal: PRINCIPAL, credential: syntheticCredential, transport, now: () => Date.parse('2026-10-20T01:00:00Z') };
    const first = await runCli(['assessments', '77001', '--since', '2026-09-01', '--end-date', '2026-09-30', '--store-dir', storeDir], o);
    expect(first.exitCode).toBe(EXIT_OK);
    dropDate = true;
    const second = await runCli(['assessments', '77001', '--since', '2026-10-01', '--end-date', '2026-10-31', '--store-dir', storeDir], o);
    expect(second.exitCode).toBe(EXIT_OK);
    const secondData = JSON.parse(second.stdout).data as Record<string, unknown>;
    const secondNos = (secondData.results as Array<{ testing_no: string }>).map((r) => r.testing_no);
    expect(secondNos).not.toContain('6104');
    // Not in silence: an older sitting whose kept day lies outside the asked days stands in outside, and the form of what stood for the day is told without a value.
    expect(secondData.outsideWindow).toBeUndefined();
    expect(secondData.outside).toMatchObject([{ testing_no: '6104', taken_date: '2026-09-15', score: 92 }]);
    expect(secondData.undatedForms).toEqual({ 'getStudentExamResult: absent': 1 });
    const cache = new AcademyReadCache({ storeDir });
    try {
      expect(cache.queryAssessmentResults('77001', '2026-09-01', '2026-09-30')).toMatchObject([
        { testing_no: '6104', taken_date: '2026-09-15', score: 92 },
      ]);
    } finally {
      cache.close();
    }
    const spoolLines = readFileSync(join(storeDir, 'spool', 'assessment_result', 'assess_77001_all.jsonl'), 'utf8')
      .trim().split('\n').map((l) => JSON.parse(l) as { testing_no: string; taken_date: string | null });
    expect(spoolLines.find((r) => r.testing_no === '6104')?.taken_date).toBe('2026-09-15');
  });

  test('a kept day before --since named without a day stands in outside with its day and items when --items is passed', async () => {
    const storeDir = makeTempStore();
    let dropDate = false;
    const { transport } = createFakeLmsTransport({
      onAssessmentQuery: () => [
        {
          ass_no: '1001',
          test_gubun: '1161',
          p_no: '4104',
          testing_no: '6104',
          testing_name: 'Synthetic Assessment 6104',
          ...(dropDate ? {} : { apply_date: '2026-09-15' }),
          score: dropDate ? 92 : 80,
          questions: 20,
        },
      ],
    });
    const o: CliRuntimeOverrides = { storeDir, principal: PRINCIPAL, credential: syntheticCredential, transport, now: () => Date.parse('2026-10-20T01:00:00Z') };
    expect((await runCli(['assessments', '77001', '--since', '2026-09-01', '--end-date', '2026-09-30', '--store-dir', storeDir], o)).exitCode).toBe(EXIT_OK);
    dropDate = true;
    const second = await runCli(['assessments', '77001', '--since', '2026-10-01', '--end-date', '2026-10-31', '--items', '--store-dir', storeDir], o);
    expect(second.exitCode).toBe(EXIT_OK);
    const data = JSON.parse(second.stdout).data as {
      results: Array<{ testing_no: string }>;
      outside?: Array<{ testing_no: string; taken_date: string | null; score: number | null; correct_count: number | null; item_count: number | null; wrong_ordinals: string | null; items?: unknown[] }>;
    };
    expect(data.results.map((r) => r.testing_no)).not.toContain('6104');
    expect(data.outside).toMatchObject([
      { testing_no: '6104', taken_date: '2026-09-15', score: 92, correct_count: 2, item_count: 3, wrong_ordinals: '2' },
    ]);
    expect(data.outside?.[0]?.items).toHaveLength(3);
  });

  test('--fill counts an outside sitting, stores its items, and passes undatedForms through', async () => {
    const storeDir = makeTempStore();
    let dropDate = false;
    const { transport } = createFakeLmsTransport({
      onAssessmentQuery: () => [
        {
          ass_no: '1001',
          test_gubun: '1161',
          p_no: '4104',
          testing_no: '6104',
          testing_name: 'Synthetic Assessment 6104',
          ...(dropDate ? {} : { apply_date: '2026-09-15' }),
          score: dropDate ? 92 : 80,
          questions: 20,
        },
      ],
    });
    const o: CliRuntimeOverrides = { storeDir, principal: PRINCIPAL, credential: syntheticCredential, transport, now: () => Date.parse('2026-10-20T01:00:00Z') };
    expect((await runCli(['assessments', '77001', '--since', '2026-09-01', '--end-date', '2026-09-30', '--store-dir', storeDir], o)).exitCode).toBe(EXIT_OK);
    dropDate = true;
    const fill = await runCli(['assessments', '--student-key', '77001', '--since', '2026-10-01', '--fill', '--store-dir', storeDir], o);
    expect(fill.exitCode).toBe(EXIT_OK);
    const data = JSON.parse(fill.stdout).data as Record<string, unknown>;
    expect(data).toMatchObject({ sittings: 2, sittingsWithItems: 2, undatedForms: { 'getStudentExamResult: absent': 1 } });
    expect(data.sittingsWithoutResults).toBeUndefined();
    const cache = new AcademyReadCache({ storeDir });
    try {
      expect(cache.queryAttemptItems({ studentId: '77001', testingNo: '6104' })).toHaveLength(3);
    } finally {
      cache.close();
    }
  });

  const outsideQuery = (dropDate: () => boolean) => ({
    onAssessmentQuery: () => [{
      ass_no: '1001', test_gubun: '1161', p_no: '4104', testing_no: '6104', testing_name: 'Synthetic Assessment 6104',
      ...(dropDate() ? {} : { apply_date: '2026-09-15' }), score: dropDate() ? 92 : 80, questions: 20,
    }],
  });

  test('an outside sitting read with --testing-no and an empty study result uses actTestingResultDetail', async () => {
    const storeDir = makeTempStore();
    let dropDate = false;
    const { transport: baseTransport } = createFakeLmsTransport(outsideQuery(() => dropDate));
    const transport: SourceTransport = async (url, init) => {
      const form = new URLSearchParams(typeof init.body === 'string' ? init.body : '');
      const name = form.get('reqCmd') ?? form.get('p_process');
      if (name === 'getStudyResultSingleTestingSingleUser' && dropDate) {
        return Response.json({ result: 'OK', print_list: [] });
      }
      if (name === 'actTestingResultDetail' && form.get('p_no') === '4104' && form.get('testing_no') === '6104') {
        return Response.json({
          result: 'OK',
          test_info_list: [{
            user_name: 'Student Alpha',
            multiple_list: [{ answer_result_exp: 'O', score: 5 }],
            subjective_list: [{ answer_result_exp: 'X', score: 0 }],
          }],
        });
      }
      return baseTransport(url, init);
    };
    const o: CliRuntimeOverrides = { storeDir, principal: PRINCIPAL, credential: syntheticCredential, transport, now: () => Date.parse('2026-10-20T01:00:00Z') };
    expect((await runCli(['assessments', '77001', '--since', '2026-09-01', '--end-date', '2026-09-30', '--store-dir', storeDir], o)).exitCode).toBe(EXIT_OK);
    dropDate = true;
    const res = await runCli(['assessments', '77001', '--since', '2026-10-01', '--end-date', '2026-10-31', '--testing-no', '6104', '--store-dir', storeDir], o);
    expect(res.exitCode).toBe(EXIT_OK);
    const data = JSON.parse(res.stdout).data as { attemptDetail: Record<string, unknown> | null; attemptDetailNote?: string };
    expect(data.attemptDetailNote).toBeUndefined();
    expect(data.attemptDetail).toMatchObject({ sourceCall: 'actTestingResultDetail', paperNo: '4104', itemCount: 2, correctCount: 1, wrongOrdinals: [2] });
  });

  test('an outside sitting read with --testing-no --fresh and a study result keeps paper_no and ass_no', async () => {
    const storeDir = makeTempStore();
    let dropDate = false;
    const { transport } = createFakeLmsTransport(outsideQuery(() => dropDate));
    const o: CliRuntimeOverrides = { storeDir, principal: PRINCIPAL, credential: syntheticCredential, transport, now: () => Date.parse('2026-10-20T01:00:00Z') };
    expect((await runCli(['assessments', '77001', '--since', '2026-09-01', '--end-date', '2026-09-30', '--store-dir', storeDir], o)).exitCode).toBe(EXIT_OK);
    dropDate = true;
    expect((await runCli(['assessments', '77001', '--since', '2026-10-01', '--end-date', '2026-10-31', '--testing-no', '6104', '--fresh', '--store-dir', storeDir], o)).exitCode).toBe(EXIT_OK);
    const cache = new AcademyReadCache({ storeDir });
    try {
      const items = cache.queryAttemptItems({ studentId: '77001', testingNo: '6104' });
      expect(items).toHaveLength(3);
      expect(items.every((it) => it.paper_no === '4104' && it.ass_no === '1001')).toBe(true);
    } finally {
      cache.close();
    }
  });

  test('a plain read of the same days followed by --fill within ten minutes counts the outside sitting and stores its items', async () => {
    const storeDir = makeTempStore();
    let dropDate = false;
    let nowMs = Date.parse('2026-10-20T01:00:00Z');
    const { transport } = createFakeLmsTransport(outsideQuery(() => dropDate));
    const o: CliRuntimeOverrides = { storeDir, principal: PRINCIPAL, credential: syntheticCredential, transport, now: () => nowMs };
    expect((await runCli(['assessments', '77001', '--since', '2026-09-01', '--end-date', '2026-09-30', '--store-dir', storeDir], o)).exitCode).toBe(EXIT_OK);
    dropDate = true;
    expect((await runCli(['assessments', '77001', '--since', '2026-10-01', '--end-date', '2026-10-20', '--store-dir', storeDir], o)).exitCode).toBe(EXIT_OK);
    nowMs += 5 * 60_000;
    const fill = await runCli(['assessments', '--student-key', '77001', '--since', '2026-10-01', '--fill', '--store-dir', storeDir], o);
    expect(fill.exitCode).toBe(EXIT_OK);
    expect(JSON.parse(fill.stdout).data).toMatchObject({ sittings: 2, sittingsWithItems: 2, undatedForms: { 'getStudentExamResult: absent': 1 } });
    const cache = new AcademyReadCache({ storeDir });
    try {
      expect(cache.queryAttemptItems({ studentId: '77001', testingNo: '6104' })).toHaveLength(3);
    } finally {
      cache.close();
    }
  });

  test('undatedForms skips appTestingList rows removed by type filter and rows dated by getStudentExamResult', async () => {
    const storeDir = makeTempStore();
    const appRows: Array<Record<string, unknown>> = [
      { ass_no: '1001', p_no: '4105', testing_no: '6105', testing_name: 'Synthetic Exam 6105', score: 85, questions: 20 },
      { ass_no: '1005', p_no: '4106', testing_no: '6106', testing_name: 'Synthetic DailyTest 6106', score: 90, questions: 10 },
    ];
    const { transport: baseTransport } = createFakeLmsTransport({
      onAssessmentQuery: () => [
        { ass_no: '1001', test_gubun: '1161', p_no: '4105', testing_no: '6105', testing_name: 'Synthetic Exam 6105', apply_date: '2026-10-10', score: 85, questions: 20 },
      ],
    });
    const transport: SourceTransport = async (url, init) => {
      const parsed = new URL(url);
      const form = new URLSearchParams(typeof init.body === 'string' ? init.body : '');
      if (parsed.pathname === '/servlet/controller.first.RegAppCommandServlet' && form.get('reqCmd') === 'appTestingList') {
        return Response.json({ result: 'OK', data: { testing_list: appRows } });
      }
      return baseTransport(url, init);
    };
    const o: CliRuntimeOverrides = { storeDir, principal: PRINCIPAL, credential: syntheticCredential, transport, now: () => Date.parse('2026-10-20T01:00:00Z') };
    const first = await runCli(['assessments', '77001', '--type', 'fa', '--since', '2026-10-01', '--end-date', '2026-10-31', '--store-dir', storeDir], o);
    expect(first.exitCode).toBe(EXIT_OK);
    const firstData = JSON.parse(first.stdout).data as { results: Array<{ testing_no: string; taken_date: string | null }>; undatedForms?: Record<string, number> };
    expect(firstData.undatedForms).toBeUndefined();
    expect(firstData.results).toMatchObject([{ testing_no: '6105', taken_date: '2026-10-10' }]);
    appRows.push({ ass_no: '1001', p_no: '4107', testing_no: '6107', testing_name: 'Synthetic Exam 6107', score: 75, questions: 10 });
    const second = await runCli(['assessments', '77001', '--type', 'fa', '--since', '2026-10-01', '--end-date', '2026-10-31', '--fresh', '--store-dir', storeDir], o);
    expect(second.exitCode).toBe(EXIT_OK);
    expect(JSON.parse(second.stdout).data.undatedForms).toEqual({ 'appTestingList: absent': 1 });
  });

  test('assessments --items re-reads stored items when itemsHold is false and reports hybrid_incremental when all items came from cache', async () => {
    const storeDir = makeTempStore();
    let nowMs = Date.parse('2026-10-15T01:00:00Z'); // 2026-10-15 10:00 KST
    let printReads = 0;
    const { transport: baseTransport } = createFakeLmsTransport({
      onAssessmentQuery: () => [
        { ass_no: '1001', test_gubun: '1161', p_no: '4108', testing_no: '6108', testing_name: 'Synthetic Exam 6108', apply_date: '2026-10-15', score: 85, questions: 3 },
      ],
    });
    const transport: SourceTransport = async (url, init) => {
      const form = new URLSearchParams(typeof init.body === 'string' ? init.body : '');
      if (form.get('p_process') === 'getStudyResultSingleTestingSingleUser') printReads++;
      return baseTransport(url, init);
    };
    const o: CliRuntimeOverrides = { storeDir, principal: PRINCIPAL, credential: syntheticCredential, transport, now: () => nowMs };

    // Read on the test day (2026-10-15): itemsHold is false until Seoul end of 2026-10-16.
    const first = await runCli(['assessments', '77001', '--since', '2026-10-15', '--end-date', '2026-10-15', '--items', '--store-dir', storeDir], o);
    expect(first.exitCode).toBe(EXIT_OK);
    expect(printReads).toBe(1);

    // Next day (2026-10-16 10:00 KST): itemsHold is still false -> must re-read items from LMS.
    nowMs = Date.parse('2026-10-16T01:00:00Z');
    const second = await runCli(['assessments', '77001', '--since', '2026-10-15', '--end-date', '2026-10-15', '--items', '--store-dir', storeDir], o);
    expect(second.exitCode).toBe(EXIT_OK);
    expect(printReads).toBe(2);

    // On 2026-10-17 10:00 KST, observe items after Seoul end of 2026-10-16 so itemsHold becomes true.
    nowMs = Date.parse('2026-10-17T01:00:00Z');
    const third = await runCli(['assessments', '77001', '--since', '2026-10-15', '--end-date', '2026-10-15', '--items', '--store-dir', storeDir], o);
    expect(third.exitCode).toBe(EXIT_OK);
    expect(printReads).toBe(3);

    // Expand window so list runs live (not Fast Path C), while every item is already final in cache: 0 item reads and source is not lms_live.
    const fourth = await runCli(['assessments', '77001', '--since', '2026-10-14', '--end-date', '2026-10-15', '--items', '--store-dir', storeDir], o);
    expect(fourth.exitCode).toBe(EXIT_OK);
    expect(printReads).toBe(3);
    expect(JSON.parse(fourth.stdout).cache).toMatchObject({ hit: false, source: 'hybrid_incremental' });
  });
});
