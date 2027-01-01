import {expect,test} from 'bun:test';
import {createAcademyReadPlan,executeAcademyRead} from '../../src/lms/academyReadProtocol';
test('public preparation admits explicit exact answers without widening metadata output',async()=>{
  const plan=createAcademyReadPlan({family:'item_answer',teacherLabel:'Invented teacher',teacherKey:'7001',lectureKeys:['8101','8102'],answerReadAdmission:true});
  expect(plan.family).toBe('item_answer');
  const result=await executeAcademyRead(plan,{origin:'https://dc.gang-a.kr',authenticatedTeacherVisible:true,principalKey:'7001',fetcher:async(url)=>{
    const key=new URL(url,'https://dc.gang-a.kr').searchParams.get('lecture_list')!;
    return Response.json({result:'OK',rows:[{id:key,lecture_key:key,outer_lecture_key:'8201',unit_name:'Invented unit',pat_name:'Invented pattern',difficulty:1,play_seconds:0,answer:'1|_|42'}]});
  }});
  expect(result).toMatchObject({family:'item_answer',status:'observed',pendingAnswerLabels:[],nativePrintInvoked:false,automaticRetryAllowed:false});
  expect(result.itemAnswers).toHaveLength(2);
  expect(()=>createAcademyReadPlan({family:'item_answer',teacherLabel:'Invented teacher',teacherKey:'7001',lectureKeys:['8101'],answerReadAdmission:false})).toThrow();
});
test('a foreign principal cannot read any answer even with a visible login shell',async()=>{
  const plan=createAcademyReadPlan({family:'item_answer',teacherLabel:'Invented teacher',teacherKey:'7001',lectureKeys:['8101'],answerReadAdmission:true});
  let calls=0;
  await expect(executeAcademyRead(plan,{origin:'https://dc.gang-a.kr',authenticatedTeacherVisible:true,principalKey:'7002',fetcher:async()=>{calls++;return Response.json({});}})).rejects.toThrow('exact_teacher_principal_required');
  expect(calls).toBe(0);
});
