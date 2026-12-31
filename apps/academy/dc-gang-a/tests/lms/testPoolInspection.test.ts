import {expect,test} from 'bun:test';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {inspectTestPoolDocument,testPoolSelectorDefaults} from '../../src/lms/testPoolInspection';
import {sourceDomParser,AcademyHttpClient,OwnerSessionCache,executeWithOwnerSession,type AcademyPrincipal,type SourceTransport} from '../../src/lms/academyHttpClient';
test('TestPool inspection exports structure without executing write controls or exporting private values',()=>{
  const html='<iframe src="/common/etest_pool.jsp"></iframe><input name="teacher" value="synthetic-private"><select name="unit"><option value="secret-id">label</option></select><button onclick="create()">생성</button><script>function create(){fetch("/common/etest_pool.jsp")}globalThis.executed=true</script>';
  const result=inspectTestPoolDocument(html,sourceDomParser.parseFromString);
  expect(result.etestPoolTabReferenced).toBe(true);expect(result.controls[1]!.optionCount).toBe(1);
  expect(result.functionNames).toEqual(['create']);expect(result.sourceHandlersExecuted).toBe(false);
  expect(JSON.stringify(result)).not.toContain('synthetic-private');expect(JSON.stringify(result)).not.toContain('secret-id');
  expect((globalThis as any).executed).toBeUndefined();
});
test('session error scripts are authentication failures, even under HTTP 200',()=>{
  expect(()=>inspectTestPoolDocument('<script>top.location.href="/error/normal_session_error.jsp"</script>',sourceDomParser.parseFromString)).toThrow('test_pool_authentication_required');
});
test('unauthenticated index inspection sends no requests',async()=>{
  let calls=0;const client=new AcademyHttpClient({teacherLabel:'Synthetic',teacherKey:'1',collegeKey:'2'},async()=>{calls++;return new Response('');});
  await expect(client.inspectTestPoolIndex()).rejects.toThrow('authentication_required');expect(calls).toBe(0);
});
test('selector scope requires exact rendered literals and rejects missing or conflicting defaults',()=>{
  const source='var make_school_key=0; var category_iden="SYNTHETIC"; var categ_type="0";';
  expect(testPoolSelectorDefaults(source)).toEqual({make_school_key:'0',category_iden:'SYNTHETIC',categ_type:'0'});
  expect(()=>testPoolSelectorDefaults(source+'var categ_type="1";')).toThrow('test_pool_selector_default_unqualified');
  expect(()=>testPoolSelectorDefaults('var category_iden=guess();')).toThrow('test_pool_selector_default_unqualified');
});

const PRINCIPAL:AcademyPrincipal={teacherLabel:'Synthetic Teacher',teacherKey:'99001',collegeKey:'88001'};
const LOGIN_HTML='<form id="loginForm" name="loginForm" method="post">'
  +'<input name="p_process"><input name="p_prino"><input name="p_groupno">'
  +'<input name="userpwd"><input name="userid"><input name="cf_pc"><input name="cf_user">'
  +'<input name="autoLoginCheck"><input name="autoLoginKey"></form>'
  +'<script>document.loginForm.action = "/servlet/controller.login.LoginServlet"; document.loginForm.p_process.value = "c_login";</script>';
const PRINCIPAL_HTML='<a href="/logout">Synthetic Teacher- [로그아웃]</a>'
  +'<form name="userForm"><input name="pri_no" value="99001"></form>'
  +'<form name="form1"><input name="g_pri_no" value="99001"><input name="g_clg_no" value="88001"><input name="g_mem_type" value="teacher"></form>';
const GOOD_SELECTOR='<html><body><script>var make_school_key = "88001"; var category_iden = "1"; var categ_type = "0";</script></body></html>';
const CONFLICTING_SELECTOR='<html><body><script>var make_school_key = "88001"; var category_iden = "1"; var categ_type = "0"; var categ_type = "1";</script></body></html>';
const CATEGORIES_JSON=JSON.stringify([{key:'10',title:'Synthetic Root',cl1:1,cl2:0,cl3:0,cl4:0,isLazy:true,isFolder:true}]);

function withSessionCache(fn:(cache:OwnerSessionCache)=>Promise<void>){
  const dir=mkdtempSync(join(tmpdir(),'pool-sess-'));
  const cache=new OwnerSessionCache({sessionPath:join(dir,'session','lms-session.json')});
  return fn(cache).finally(()=>rmSync(dir,{recursive:true,force:true}));
}

function makePoolTransport(staleSelector:string,freshSelector=GOOD_SELECTOR){
  let logins=0;
  const transport:SourceTransport=async(url,init)=>{
    const path=new URL(url).pathname;
    if(path==='/c_login.jsp')return new Response(LOGIN_HTML,{status:200,headers:{'Content-Type':'text/html; charset=utf-8'}});
    if(path==='/servlet/controller.login.LoginServlet'){
      logins++;
      return new Response('',{status:200,headers:{'Set-Cookie':'JSESSIONID=fresh-'+logins+'; Path=/'}});
    }
    if(path==='/servlet/controller.coursemanage.CourseManageServlet')return new Response(PRINCIPAL_HTML,{status:200,headers:{'Content-Type':'text/html; charset=utf-8'}});
    if(path==='/common/testpage/testpage_select_hwp.jsp'){
      const isFresh=(init.headers as Record<string,string>|undefined)?.Cookie?.includes('JSESSIONID=fresh-')
        ??new Headers(init.headers).get('cookie')?.includes('JSESSIONID=fresh-');
      return new Response(isFresh?freshSelector:staleSelector,{status:200,headers:{'Content-Type':'text/html; charset=utf-8'}});
    }
    if(path==='/servlet/controller.common.TestPageShowServlet'){
      return new Response(CATEGORIES_JSON,{status:200,headers:{'Content-Type':'application/json; charset=utf-8'}});
    }
    throw Error('unexpected_test_path:'+path);
  };
  return {transport,getLogins:()=>logins};
}

for(const [label,body] of [
  ['normal error page','<script>top.location.href="/error/normal_session_error.jsp"</script>'],
  ['pop-up error','<script>top.location.href="/error/popup_session_error.jsp"</script>'],
  ['login script','<script>location.href="/c_login.jsp"</script>'],
  ['empty body',''],
  ['empty values','<script>var make_school_key=""; var category_iden=""; var categ_type="";</script>'],
] as const){
  test(`dead cached session (${label}) retries once and succeeds after one login`,async()=>{
    await withSessionCache(async cache=>{
      cache.write(PRINCIPAL,'stale-1');
      const {transport,getLogins}=makePoolTransport(body);
      const res=await executeWithOwnerSession({
        mode:'read',principal:PRINCIPAL,credential:()=>({username:'syn-user',password:['syn','pw'].join('-')}),
        transport,sessionCache:cache,
        run:client=>client.inspectTestPoolCategoryTree(),
      });
      expect(getLogins()).toBe(1);
      expect(res.nodes).toHaveLength(1);
      expect(res.nodes[0]!.title).toBe('Synthetic Root');
    });
  });
}

test('good cached session selector page performs zero logins',async()=>{
  await withSessionCache(async cache=>{
    cache.write(PRINCIPAL,'valid-1');
    const {transport,getLogins}=makePoolTransport(GOOD_SELECTOR);
    const res=await executeWithOwnerSession({
      mode:'read',principal:PRINCIPAL,credential:()=>({username:'syn-user',password:['syn','pw'].join('-')}),
      transport,sessionCache:cache,
      run:client=>client.inspectTestPoolCategoryTree(),
    });
    expect(getLogins()).toBe(0);
    expect(res.nodes).toHaveLength(1);
  });
});

test('two conflicting declarations after a fresh login are still refused',async()=>{
  await withSessionCache(async cache=>{
    const {transport,getLogins}=makePoolTransport(GOOD_SELECTOR,CONFLICTING_SELECTOR);
    await expect(executeWithOwnerSession({
      mode:'read',principal:PRINCIPAL,credential:()=>({username:'syn-user',password:['syn','pw'].join('-')}),
      transport,sessionCache:cache,
      run:client=>client.inspectTestPoolCategoryTree(),
    })).rejects.toThrow('test_pool_selector_default_unqualified');
    expect(getLogins()).toBe(1);
  });
});
