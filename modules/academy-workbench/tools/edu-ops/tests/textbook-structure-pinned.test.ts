import {expect,test} from 'bun:test';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {resolve} from 'node:path';
import {createHash} from 'node:crypto';
import {lookupTextbookToc} from '../src/textbook-toc.ts';

// Build determinism and the structure mapping of the textbook data (data/textbook-structure.json, invented books), ported from the
// retired academy-mcp tests/textbook-toc.test.ts (TASK-TOC-1 check 4 and repair check 5, TASK-TOC-2). The unit labels that
// DailyRecord drafts write come from this mapping, so these tests pin them.
const script=resolve(import.meta.dir,'../scripts/build-textbook-structure.ts');
// The 24 books of data/textbook-structure.json, all invented (elementary, middle and high school). The file names of the real
// catalog are checked at an installation (scripts/check-real-books.ts).
const catalogSamples='g11_algebra_gauss_sample_1 g11_algebra_gauss_sample_2 g2_basic_sample_1_1 g2_basic_sample_2_1 g3_basic_sample_1_1 g3_basic_sample_2_1 g4_ability_sample_1_1 g4_ability_sample_1_2 g5_ability_sample_1_1 g5_develop_sample_1_1 g5_develop_sample_1_2 g5_develop_sample_2_1 g5_develop_sample_2_2 g5_highest_sample_1_1 g5_sigma_sample_1_1 g6_ability_sample_2_1 g6_develop_sample_2_1 g6_highest_sample_1_1 g7_gauss_sample_1_1 g7_gauss_sample_1_2 g7_pascal_sample_1_1 g7_sigma_sample_1_1 g9_davinci_sample_2_3 g9_gauss_sample_2_3'.split(' ').map(stem=>stem+'.pdf');

test('check 4: the build script gives the same bytes on two runs over the same raw extraction',async()=>{
  const dir=await mkdtemp(resolve(tmpdir(),'toc-build-'));
  try{
    const raw=resolve(import.meta.dir,'textbook-toc-raw'),outs=[resolve(dir,'a.json'),resolve(dir,'b.json')];
    for(const out of outs){
      const run=Bun.spawn([process.execPath,script,'--toc-only','--raw',raw,'--out',out],{stdout:'pipe',stderr:'pipe'});
      expect(await run.exited).toBe(0);
    }
    const [a,b]=await Promise.all(outs.map(out=>readFile(out)));
    expect(createHash('sha256').update(a!).digest('hex')).toBe(createHash('sha256').update(b!).digest('hex'));
    const parsedOut=JSON.parse(a!.toString());
    expect(parsedOut.schemaVersion).toBe('academy.textbook-structure/2');
    const records=parsedOut.records;
    expect(records.map((r:any)=>r.book)).toEqual(['가우스 5-1-2','시그마 중1-1']);
    // The plan table: the body page that the loose extraction matched (page 18) is not in the TOC.
    expect(records[0].toc).not.toContain('써넣으시오');
    expect(records[0].tocUnits.find((u:any)=>u.code==='6-5')).toMatchObject({title:'연꼬리와 바람개비의 무게',pages:'158'});
    // A coded list without the plan-table words is a TOC page as well.
    expect(records[1].tocUnits.slice(0,2)).toEqual([{chapter:'1',chapterTitle:null,code:'1-1',title:'씨앗갈래',pages:'6'},{chapter:'1',chapterTitle:null,code:'1-2',title:'최대묶음',pages:'15'}]);
  }finally{await rm(dir,{recursive:true,force:true});}
},30000);

test('repair check 5: the build over raw pages 1-16 keeps the TOC page, drops the plan grid and body pages, and repeats its bytes',async()=>{
  const dir=await mkdtemp(resolve(tmpdir(),'toc-build-1r-'));
  try{
    const raw=resolve(import.meta.dir,'textbook-toc-raw-1r'),outs=[resolve(dir,'a.json'),resolve(dir,'b.json')];
    for(const out of outs){
      const run=Bun.spawn([process.execPath,script,'--toc-only','--toc-raw',raw,'--out',out],{stdout:'pipe',stderr:'pipe'});
      expect(await run.exited).toBe(0);
    }
    const [a,b]=await Promise.all(outs.map(out=>readFile(out)));
    expect(a!.equals(b!)).toBe(true);
    const records=JSON.parse(a!.toString()).records;
    expect(records.map((r:any)=>r.book)).toEqual(['가우스 2-1','다빈치 중3-2']);
    expect(records[0]).toMatchObject({noTextToc:false,outline:[]});
    expect(records[0].toc).toMatch(/^초2 - 1\n/);
    expect(records[0].toc).not.toContain('써넣으시오');
    expect(records[1].toc).toMatch(/^중3-2\n/);
    expect(records[1].toc).not.toContain('회차');
    expect(records[1].tocUnits.map((u:any)=>u.code)).toEqual(['5-1','5-2',null,'6-1','6-2','6-3',null,'7-1','7-2',null]);
  }finally{await rm(dir,{recursive:true,force:true});}
},30000);

// TASK-TOC-2. The structure of every book: 대단원-중단원-소단원 with the code of each source.
test('structure: every catalog sample book has its hierarchy and per-source codes', () => {
  const data = JSON.parse(readFileSync(resolve(import.meta.dir, '../data/textbook-structure.json'), 'utf8'));
  expect(data.schemaVersion).toBe('academy.textbook-structure/2');
  expect(data.records.map((r: {filename: string}) => r.filename).sort()).toEqual([...catalogSamples].sort());
  for (const r of data.records) { expect(r.sourceSha256).toMatch(/^[a-f0-9]{64}$/); expect(r.units.length).toBeGreaterThan(0); }
});
test('structure: middle-school Gauss 2-4-5 is 씨앗과 꽃송이 > 꽃송이의 정리 > 꽃송이의 나누기; LMS and DailyTest say 2-5', () => {
  const out: any = lookupTextbookToc('가우스 중1-1-1', '2-4-5');
  const units = out.records[0].structure.units;
  expect(units.length).toBe(1);
  expect(units[0].names).toEqual(['씨앗과 꽃송이', '꽃송이의 정리', '꽃송이의 나누기']);
  expect(units[0].codes.dailyRecord).toEqual({code: '2-4-5', basis: 'teacher_confirmed'});
  expect(units[0].codes.lms.code).toBe('2-5');
  expect(out.records[0].structure.bookDisplay).toEqual({text: '가우스 중학교 1학년 1학기(시리즈 1)', basis: 'teacher_confirmed'});
  const four: any = lookupTextbookToc('가우스 중1-1-1', '2-4-4');
  expect(four.records[0].structure.units.find((u: any) => u.codes.dailyRecord.code === '2-4-4').recordLabel).toMatchObject({text: '대단원2.씨앗과 꽃송이 > 중단원04.꽃송이의 정리 > 소단원4.꽃송이의 묶음', basis: 'teacher_confirmed'});
  const dt: any = lookupTextbookToc('가우스 5-2-2', '2-4-5');
  expect(dt.records[0].structure.units.find((u: any) => u.matchedBy.includes('dailyTest')).recordLabel.text).toBe('대단원4.물병의 묶음 > 소단원5.(1보다 작은 물병)×(1보다 작은 물병)의 정리');
  // A two-part code names a minor for the LMS and a middle unit for the DailyRecord path: matchedBy keeps them apart.
  const two: any = lookupTextbookToc('가우스 중1-1-1', '2-4');
  const by = two.records[0].structure.units.map((u: any) => [u.minor.title, u.matchedBy.join(',')]);
  expect(by).toEqual([['꽃송이의 보탬과 덜기', 'middle'], ['꽃송이의 묶음', 'minor,middle,lms,dailyTest'], ['꽃송이의 나누기', 'middle']]);
});
test('structure: elementary Gauss 4-7 is 물병의 묶음 > 물의 눈금표의 위치 and its DailyTest code carries the term', () => {
  const out: any = lookupTextbookToc('가우스 5-2-2', '4-7');
  const u = out.records[0].structure.units[0];
  expect(u.names).toEqual(['물병의 묶음', '물의 눈금표의 위치']);
  expect(u.codes.dailyTest).toEqual({code: '2-4-7', basis: 'teacher_confirmed'});
  expect(u.middle).toBeNull();
});
test('structure: elementary Davinci keeps the study group (1-2 리본의 나누기 (2)) as the LMS unit', () => {
  const out: any = lookupTextbookToc('다빈치 6-2-1', '1-2');
  const units = out.records[0].structure.units.filter((u: any) => u.matchedBy.includes('lms'));
  expect(units.length).toBeGreaterThan(0);
  for (const u of units) expect(u.names.slice(0, 2)).toEqual(['리본의 나누기', '리본의 나누기 (2)']);
});
test('the build scripts write beside the real books and never into data/ of the repository',async()=>{
  const dir=await mkdtemp(resolve(tmpdir(),'toc-build-real-'));
  try{
    const raw=resolve(import.meta.dir,'textbook-toc-raw'),env={...process.env,EDU_OPS_TEXTBOOK_DIR:dir};
    const run=async(...args:string[])=>{const p=Bun.spawn([process.execPath,...args],{env,stdout:'pipe',stderr:'pipe'});return [await p.exited,await new Response(p.stderr).text()] as const;};
    expect((await run(script,'--toc-only','--raw',raw))[0]).toBe(0);
    expect(JSON.parse(await readFile(resolve(dir,'textbook-structure.json'),'utf8')).records.length).toBe(2);
    const lms=resolve(import.meta.dir,'../scripts/build-textbook-structure-lms.ts');
    await Bun.write(resolve(dir,'units/index.json'),'[]');
    expect((await run(lms,'--units',resolve(dir,'units')))[0]).toBe(0);
    expect(JSON.parse(await readFile(resolve(dir,'textbook-structure-lms.json'),'utf8')).records).toEqual([]);
    const data=resolve(import.meta.dir,'../data'),before=await Promise.all(['','-lms'].map(n=>readFile(resolve(data,'textbook-structure'+n+'.json'),'utf8')));
    for(const [code,err] of [await run(script,'--toc-only','--raw',raw,'--out',resolve(data,'textbook-structure.json')),await run(lms,'--units',resolve(dir,'units'),'--out',resolve(data,'textbook-structure-lms.json'))]){
      expect(code).not.toBe(0);
      expect(err).toContain('textbook_structure_out_in_repository');
    }
    expect(await Promise.all(['','-lms'].map(n=>readFile(resolve(data,'textbook-structure'+n+'.json'),'utf8')))).toEqual(before);
  }finally{await rm(dir,{recursive:true,force:true});}
},30000);
