/**
 * What surrounds the rows of the live list of notices (read on 2026-12-24; invented values): the two fields that say which month and pupil the
 * page is of, and the pager, which has a link for every further page and none when there is no other. `pages` 0: a month without a notice.
 */
export function listPageEnd(month: string, studentName = '', pages = 1): string {
  const link = (n: number, label: string): string => `<a href='javascript:goPage(${n});' class='o2-page-link o2-page-box'>${label}</a>`;
  const none = (icon: string): string => `<span class='o2-page-link o2-page-box disable'><i class='fa-solid fa-${icon}'></i></span>`;
  const further = none('angle-right') + (pages > 1 ? link(pages, '&raquo;') : none('angles-right'));
  return (
    `<input class="input-box" name="send_month" id="send_month" type="text" value="${month}">` +
    `<input class="input-box" name="student_name" id="student_name" type="text" placeholder="이름" value="${studentName}">` +
    `<div class="page-list"> ${none('angles-left')}${none('angle-left')}${pages > 0 ? "<span class='o2-page-link o2-page-select-box'>1</span>" : ''}` +
    `${Array.from({length: Math.max(0, pages - 1)}, (_, i) => link(i + 2, String(i + 2))).join('')}${further} </div>`
  );
}

/** The live page of a month without a notice (read on 2026-12-24): the head of the table, a body without a row, and a pager without any page. */
export const emptyListPage = (month: string, studentName = ''): string =>
  `<html><body><table class="content-table thin"> <thead> <tr> ${['no', '학생이름', '부모님 번호', '알림톡 종류', '예약', '발송시간', '상태', 'action'].map(h => `<th width="10%">${h}</th>`).join(' ')}` +
  ` </tr> </thead> <tbody> </tbody> </table> ${listPageEnd(month, studentName, 0)}</body></html>`;

/** What a server answers whose notices all stand in the month that its page opens with: `html`, and for every other month an empty one. */
export function listAnswer(path: string, html: string): string {
  const asked = new URL(path, 'https://lms.example.test').searchParams;
  const month = asked.get('send_month');
  if (month === null || html.includes(`id="send_month" type="text" value="${month}"`)) return html;
  return emptyListPage(month, Buffer.from(asked.get('student_name') ?? '', 'base64').toString('utf8'));
}
