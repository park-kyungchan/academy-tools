import {expect,test} from 'bun:test';
import {existsSync,readFileSync} from 'node:fs';
import {join} from 'node:path';
import {sourceDomParser} from '../../src/lms/academyHttpClient';
import {parseCismReport} from '../../src/lms/cismWeeklyProtocol';
import {expectedPins} from '../../src/lms/expectedPagePins';
import {qualifyNativePaperSelectedQuestionsTemplate} from '../../src/lms/nativePaperReadProtocol';
import {qualifyLectureUsageTab,qualifyReusablePoolMain,qualifyReusablePoolTab} from '../../src/lms/reusableTestPoolProtocol';
import {fictionalCismHtml} from './cismWeeklyProtocol.test';
import {INVENTED_PAGE_PINS,cismProgram,poolMainProgram,poolTabProgram,selectedInputProgram,usageTabProgram} from './inventedPagePrograms';

/** The programs of the live pages are the vendor's: they lie on the server, never here. */
const REAL=process.env.ACADEMY_LMS_PAGE_DIR||'/root/workspace/private/lms-page-source';
const parse=sourceDomParser.parseFromString;
const script=(program:string)=>'<script>'+program+'</script>';
const form='<form name="regist_form">'+['title1','title2','search_word1','search_word2','keyword_title'].map(name=>'<input name="'+name+'">').join('')+'</form>';
const button='<button onclick="javascript:onSaveETestPoolButtonClick();">재사용을 위해 입력된 정보 저장</button>';
/** Every pinned program through the production pins: no expected pin is given. */
const production:Record<string,(program:string)=>unknown>={
 'pool-tab.js':program=>qualifyReusablePoolTab(form+button+script(program),parse),
 'pool-main.js':program=>qualifyReusablePoolMain(script(program),parse),
 'usage-tab.js':program=>qualifyLectureUsageTab(form+script(program),parse),
 'selected-input.js':program=>qualifyNativePaperSelectedQuestionsTemplate(script(program),parse),
 'cism.js':program=>parseCismReport(fictionalCismHtml().replace(cismProgram,()=>program),parse,'2040-10-15',{teacherKey:'90001',teacherLabel:'Fictional Teacher'}),
};

test('the production pins refuse every invented program',()=>{
 for(const [file,program] of [['pool-tab.js',poolTabProgram],['pool-main.js',poolMainProgram],['usage-tab.js',usageTabProgram],['selected-input.js',selectedInputProgram],['cism.js',cismProgram]] as const)
  expect(()=>production[file]!(program),file).toThrow(/^(reusable_pool_source_unqualified|native_paper_selected_template_unqualified|cism_wire_drift)$/);
});

test('an expected pin replaces a pin of the same name only: none is dropped, none is added',()=>{
 expect(expectedPins({a:'1',b:'2'},{b:'3',c:'4'})).toEqual({a:'1',b:'3'});
 expect(expectedPins({a:'1'})).toEqual({a:'1'});
 const {saveTestPool:_,...rest}=INVENTED_PAGE_PINS.poolTab;
 expect(()=>qualifyReusablePoolTab(form+button+script(poolTabProgram),parse,rest)).toThrow('reusable_pool_source_unqualified');
});

test.skipIf(!existsSync(REAL))('the production pins hold for the programs of the live pages, and refuse each when it is changed',()=>{
 for(const [file,qualify] of Object.entries(production)){
  const program=readFileSync(join(REAL,file),'utf8');
  expect(()=>qualify(program),file).not.toThrow();
  expect(()=>qualify(program.replace(/\}\s*$/,'changed();}')),file).toThrow();
 }
});
