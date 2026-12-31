import {REUSABLE_POOL_INDEX_PATH} from './reusableTestPoolProtocol';

/**
 * The list of the test pools (`TestPoolServlet?reqCmd=Main`, ten a page, newest first) and the items of one pool
 * (`reqCmd=getPool`). Both are GET routes of the read guard; the page's own search form is a POST and is not used.
 * The server decodes a GET query as Latin-1, so a Korean `search_word` finds nothing and gives no error: only ASCII letters and
 * digits may be sent, and the page must echo the word unchanged. A refusal is a fixed code and never quotes the answer.
 */
type ParseDocument=(text:string,mime:DOMParserSupportedType)=>Document;
export interface TestPoolListRow {poolNo:string;title:string;subTitle:string|null;grade:string|null;author:string;madeOn:string;itemCount:number}
export interface TestPoolListPage {page:number;totalPages:number;rows:TestPoolListRow[]}
export interface TestPoolItem {ordinal:number;lectureKey:string;outerLectureKey:string|null;patNo:string;patName:string|null;unitName:string|null;difficulty:string|null;type:'obj'|'sbj'|'des';
  /** The shared passage the item belongs to (`examtext_key` not 0): its own card does not hold that passage. */
  passageKey:string|null}

const HEADERS=['학년 / 시험지 제목','문항수','제작선생님','제작일'] as const;
const MAX_ROWS=100,MAX_ITEMS=500,MAX_TEXT=512;

export function testPoolListPath(input:{page:number;searchWord:string}):string{
  if(!Number.isInteger(input.page)||input.page<1||input.page>100000)throw Error('pool_page_invalid');
  if(!/^[A-Za-z0-9]{0,40}$/.test(input.searchWord))throw Error('pool_search_word_not_ascii');
  return REUSABLE_POOL_INDEX_PATH+'?'+new URLSearchParams({reqCmd:'Main',p_pageno:String(input.page),p_poolno:'',search_word:input.searchWord});
}
export function testPoolItemsPath(poolNo:string):string{
  if(!/^[1-9][0-9]{0,8}$/.test(poolNo))throw Error('pool_no_invalid');
  return REUSABLE_POOL_INDEX_PATH+'?'+new URLSearchParams({reqCmd:'getPool',pool_no:poolNo});
}

const drift=():never=>{throw Error('pool_list_page_drift');};
const text=(node:Element|null|undefined):string=>{
  const value=node?.textContent?.replace(/\s+/g,' ').trim()??'';
  return value.length>MAX_TEXT?drift():value;
};
const cellsOf=(row:Element):Element[]=>[...row.children].filter(cell=>/^(TH|TD)$/.test(cell.tagName));

export function parseTestPoolListPage(html:string,asked:{page:number;searchWord:string},parseDocument:ParseDocument):TestPoolListPage{
  const doc=parseDocument(html,'text/html');
  const words=doc.querySelectorAll('form[name=form1] input[name=search_word]');
  if(words.length!==1)drift();
  // A word the server read as other characters searched for something else: its list says nothing about the word asked for.
  if((words[0]!.getAttribute('value')??'')!==asked.searchWord)throw Error('pool_search_word_not_echoed');
  const lists=doc.querySelectorAll('.content-list'),list=lists[0];
  if(lists.length!==1||!list)return drift();
  const popups=[...list.querySelectorAll('[onclick]')].filter(node=>/^\s*popup_etest_pool/.test(node.getAttribute('onclick')??''));
  if(list.querySelector('img[src$="/no_result.png"]'))return popups.length?drift():{page:asked.page,totalPages:0,rows:[]};
  const tables=list.querySelectorAll('table.content-table'),table=tables[0];
  if(tables.length!==1||!table)return drift();
  const own=[...table.querySelectorAll('tr')].filter(row=>row.closest('table')===table);
  const header=own.shift();
  if(!header||HEADERS.some((label,index)=>text(cellsOf(header)[index])!==label)||own.length===0||own.length>MAX_ROWS)return drift();
  const rows=own.map((row):TestPoolListRow=>{
    const cells=cellsOf(row),links=cells[0]?.querySelectorAll('[onclick]')??[];
    const poolNo=links.length===1?/^\s*popup_etest_pool(?:_new)?\(\s*'?([1-9][0-9]{0,8})'?\s*,/.exec(links[0]!.getAttribute('onclick')??'')?.[1]:undefined;
    const title=text(links[0]),count=text(cells[1]),madeOn=text(cells[3]);
    if(!poolNo||!/^[0-9]{1,4}$/.test(count)||!/^20[0-9]{2}-[0-9]{2}-[0-9]{2}$/.test(madeOn))return drift();
    const extra=[...row.querySelectorAll('table.list-tooltip-table tr')];
    if(extra.length!==2||text(cellsOf(extra[0]!)[0])!=='시험지 작은 제목')return drift();
    return {poolNo,title,subTitle:text(cellsOf(extra[1]!)[0])||null,grade:text(cells[0]!.querySelector('.list-sub-content'))||null,author:text(cells[2]),madeOn,itemCount:Number(count)};
  });
  if(rows.length!==popups.length||new Set(rows.map(row=>row.poolNo)).size!==rows.length)return drift();
  const selected=doc.querySelectorAll('.page-list .o2-page-select-box');
  if(selected.length!==1||text(selected[0])!==String(asked.page))return drift();
  const linked=[...doc.querySelectorAll('.page-list a[href]')].map(link=>Number(/goPage\(([0-9]{1,6})\)/.exec(link.getAttribute('href')??'')?.[1]??0));
  return {page:asked.page,totalPages:Math.max(asked.page,...linked),rows};
}

/** The items of one pool in their order. The source rows also hold the answer key (`answer`): only the named members leave this parser. */
export function parseTestPoolItems(raw:string):TestPoolItem[]{
  let body:unknown;
  try{body=JSON.parse(raw);}catch{throw Error('pool_items_invalid');}
  if(!body||typeof body!=='object'||Array.isArray(body))throw Error('pool_items_invalid');
  const {result,rows}=body as Record<string,unknown>;
  if(result!=='OK')throw Error('pool_absent_or_refused');
  if(!Array.isArray(rows)||rows.length>MAX_ITEMS)throw Error('pool_items_invalid');
  if(rows.length===0)throw Error('pool_absent_or_refused');
  const key=(value:unknown):string=>{
    const digits=typeof value==='number'||typeof value==='string'?String(value):'';
    if(!/^[1-9][0-9]{0,15}$/.test(digits))throw Error('pool_items_invalid');
    return digits;
  };
  const label=(value:unknown):string|null=>{
    if(value===undefined||value===null||value==='')return null;
    if(typeof value!=='string'&&typeof value!=='number'||String(value).length>MAX_TEXT)throw Error('pool_items_invalid');
    return String(value).trim()||null;
  };
  return rows.map((row,index)=>{
    if(!row||typeof row!=='object'||Array.isArray(row))throw Error('pool_items_invalid');
    const item=row as Record<string,unknown>,type=item.sel_type;
    if(type!=='obj'&&type!=='sbj'&&type!=='des')throw Error('pool_items_invalid');
    return {ordinal:index+1,lectureKey:key(item.lecture_key),outerLectureKey:label(item.outer_lecture_key),patNo:key(item.pat_no),
      patName:label(item.pat_name),unitName:label(item.unit_name),difficulty:label(item.difficulty),type,
      passageKey:Number(item.examtext_key??0)===0?null:key(item.examtext_key)};
  });
}
