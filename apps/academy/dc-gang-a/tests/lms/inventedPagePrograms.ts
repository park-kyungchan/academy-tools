/**
 * Invented page programs in place of the ones on the LMS's pages: only the names of the pinned functions, and the few words that the
 * tests change to see a refusal, are those of the live pages. Their pins go in through the test seam `ExpectedPagePins`; without it the
 * production pins refuse every one of them (lmsPagePins.test.ts, which also holds the production pins to the real programs where they lie).
 */
import type {ExpectedPagePins} from '../../src/lms/expectedPagePins';

export const poolTabProgram=String.raw`function onSaveETestPoolButtonClick() {
 var keep = true;
 return saveTestPool(keep);
}
function saveTestPool(keep) {
 return invented.send("POST", { reqCmd: "SaveTestPool", is: keep });
}
function getPoolExamList(poolNo) {
 return invented.ask("getPool", poolNo, onGetPoolExamList);
}
function onGetPoolExamList(answer) {
 invented.show(answer.rows);
}`;

/** The page declares popup_etest_pool twice: without a parameter, then with five. */
export const poolMainProgram=String.raw`function popup_etest_pool() {
 invented.open("empty");
}
function popup_etest_pool(pool_no, title1, title2, search_word1, search_word2) {
 invented.open(pool_no, encodeURIComponent(title1), title2, search_word1, search_word2);
}
function popup_etest_pool_new(pool_no, title1, title2, search_word1, search_word2) {
 invented.openNew(pool_no, title1, title2, search_word1, search_word2);
}`;

export const usageTabProgram=String.raw`function getTextExamList() {
 return invented.keys().join("<BR>");
}
function saveUseLog() {
 return invented.send("SaveLectureUseLog", getTextExamList());
}
function showUseLog(element, lectureKey) {
 invented.ask("GET", "GetLectureListLog", lectureKey, onGetUseLogResult);
}
function onGetUseLogResult(answer) {
 if (answer.result == "result_ok") { invented.show(answer.list); }
}`;

export const selectedInputProgram=String.raw`function checkValidate(item) {
 return item.length > 9 ? "LONG" : "OK";
}
function lecture_info() {
 invented.frame.href = invented.path("GetLectureList", invented.now().getTime());
}
function onResultGetExamList() {
 var answer = invented.answer();
 if (answer.result == "OK") { invented.show(answer.rows); }
}`;

export const cismProgram=String.raw`function setCismData(field_name,id,stu_pri_no,cm_seq,grp_seq){
 invented.send('reqCmd=SetCismChartData',field_name,id,stu_pri_no,cm_seq,grp_seq);
}
function onTextareaFocusOut(obj,field_name){
 invented.send('reqCmd=SetCismContentData',field_name,obj.value);
}
`;

export const INVENTED_PAGE_PINS:Required<ExpectedPagePins>={
 cism: '7e16bdf0a5718270153493c43edb98f52209cb933a7214d1df961fdf2f1acd66',
 selected: {
  checkValidate: '165b05ab4dbe9ffc8deb1e69a4112fc7cc3a8090f51e4576d714eac40cade0bb',
  lecture_info: 'a9d8e00dd07a4ae241d9740264c8064a5283831669c936faa4b70c66fb82edf6',
  onResultGetExamList: 'cbdc0774ee1e07a6527ade533302079a6be170ce7051f7828d89c33fd0cef21c'
 },
 poolTab: {
  onSaveETestPoolButtonClick: '03cc7bc5c4b971545ec0b139cd480f2eef0829ea1b4c1e8aed4a19b021085501',
  saveTestPool: 'ab7639f1e887e9e788f997952da894715ac0a41b9bade26e7794497f5f453dbb',
  getPoolExamList: 'bc2dd5077de9c8d990a406513dd8b93a205cfcdbf554cef1ee1fcecfc7a72019',
  onGetPoolExamList: '01f0a46782bde17c274f5861f0ff268f9b0e847886bf72e183f49649a5b95583'
 },
 poolMain: {
  popup_etest_pool: '99563cd9e9218bb13386d4b05f7603e706adbb4b732acfcc7cd5f084bb6c27c8',
  popup_etest_pool_new: 'ee204f28e9c0ff9f3e73497f92c61564d7bdcbf57dadfd4892322e78583c10f5'
 },
 usage: {
  getTextExamList: '6ccf571d20aae5f77681b193c4e65229e9b4fe8191ac3bd39f0964aa5b904c32',
  saveUseLog: '8fcc712ac08761889ed06277fe9b9a49096fefa9d8e5efccbd43186420deaa3e',
  showUseLog: 'dbaa15671a9ccfb079c75bf576114267af3904d9023dfac1f23db1e016e4957b',
  onGetUseLogResult: 'dd349f3b7c2cab52fff37239a185593183d83a9f06eaf20fdc5e09ff1608a5ca'
 }
};
