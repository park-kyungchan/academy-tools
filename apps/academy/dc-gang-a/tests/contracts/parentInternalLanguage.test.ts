import {expect,test} from 'bun:test';
import {readFileSync} from 'node:fs';
import {parentInternalLanguage} from '../../src/contracts/parentInternalLanguage';

test('parent guard covers the codes of both catalogs, policy and retained textbook codes',()=>{
 const codes=new Set<string>();
 // The cover codes of the two retired edition catalogs, which named the same eight books.
 for(const [brand,code] of [['가우스','1SAG'],['다빈치','1SJ2'],['가우스','1U0U'],['다빈치','1UFJ'],['가우스','1N82'],['가우스','1N87'],['가우스','1N88'],['다빈치','1MHL']] as const){
  codes.add(code);
  expect(parentInternalLanguage.test(`- ${brand} ${code} 준비`)).toBe(true);
 }
 const policy=readFileSync(new URL('../../docs/daily-record-authoring-policy.md',import.meta.url),'utf8');
 for(const code of policy.match(/(?<![A-Za-z0-9])[1-9][A-Z][0-9][A-Z](?![A-Za-z0-9])/g)??[])codes.add(code);
 // Code-only evidence retained in textbook source assets 1b7ca85d… and 4731eee0….
 // Keep tests independent of the archived assets' unrelated private payloads.
 for(const code of ['1P6A','1U0T'])codes.add(code);
 expect(codes.size).toBe(10);
 for(const code of codes)for(const value of [code,code.toLowerCase(),code[0]+code[1]!.toLowerCase()+code.slice(2)]){
  expect(parentInternalLanguage.test(`- 가우스 5-1-2 (${value}) 준비`)).toBe(true);
  expect(parentInternalLanguage.test(`- 가우스 ${value} 준비`)).toBe(true);
 }
 expect(parentInternalLanguage.test('- 가우스 1-1-2 (1P6A) 준비')).toBe(true);
 for(const text of ['- 다빈치 1SJ2 준비','- 가우스플러스 (1U0T) 준비','- 교재 1P6A 준비','- 가우스 초5-1 1SAG 준비','- 교과서:1U0T 준비','- 시리즈 (1P6A) 준비','- 교재v3(1P6A) 준비'])expect(parentInternalLanguage.test(text)).toBe(true);
});

test('unknown publisher shapes require metadata contexts and ordinary algebra stays allowed',()=>{
 for(const code of ['2Q4Z','9Z0Q','2X3Y']){
  expect(parentInternalLanguage.test(`- 가우스 (${code}) 준비`)).toBe(true);
  expect(parentInternalLanguage.test(`- 가우스 ${code} 준비`)).toBe(true);
 }
 for(const text of ['- 단항식 2x3y를 간단히 하기','- 2x3y의 계산 연습','- (2x3y)의 계산 연습','- 다항식 3abc 계산','- x2y3를 간단히 하기','- 단항식 2X3Y를 간단히 하기','- 가우스 5-1-2 준비','- 2026-11-02까지 12문항 풀기'])expect(parentInternalLanguage.test(text)).toBe(false);
 for(const text of ['Teacher REVIEW','Ungraded','NOT COMPLETED','Insufficient TIME','VERSION:3','V 3','(1p6A)'])expect(parentInternalLanguage.test(text)).toBe(true);
});


test('known publisher codes cannot bypass admission through alternate delimiters',()=>{
 const codes=['1MHL','1N82','1N87','1N88','1P6A','1SAG','1SJ2','1U0T','1U0U','1UFJ'];
 const wrappers=[['',''],['(',')'],['[',']'],['{','}'],['「','」'],['（','）'],['"','"'],["'","'"],['<','>'],['【','】']];
 for(const code of codes)for(const value of [code,code.toLowerCase()])for(const [open,close] of wrappers){
  expect(parentInternalLanguage.test(`- 가우스 5-1-2 ${open}${value}${close} 준비`)).toBe(true);
  expect(parentInternalLanguage.test(`- ${open}${value}${close} 준비`)).toBe(true);
 }
 for(const value of ['2x3y','3abc','x2y3','[2x3y]','(2x3y)','단항식 2X3Y'])expect(parentInternalLanguage.test(`- ${value}를 간단히 하기`)).toBe(false);
});

test('the DailyRecord book form "(시리즈 N)" is allowed; other series and version labels stay excluded',()=>{
 for(const text of ['- 가우스 중학교 3학년 2학기(시리즈 3), 대단원8.어두운 별 > 중단원07.별의 밝기 > 소단원6.밝기의 비교 기본문제 풀이','- 가우스 초등학교 3학년 1학기(시리즈 3), 대단원9.먼 별 > 소단원8.별자리의 이름 예습'])expect(parentInternalLanguage.test(text)).toBe(false);
 for(const text of ['- 가우스 시리즈2 준비','- 가우스 시리즈 2 준비','- 시리즈: 2','- (시리즈 2 준비','- (시리즈 0) 준비','- 가우스 (시리즈 1) v3 준비','- 가우스(시리즈 1) (1P6A) 준비'])expect(parentInternalLanguage.test(text)).toBe(true);
});
