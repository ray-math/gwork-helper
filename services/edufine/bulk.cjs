'use strict';
const {origins,allowed}=require('../portal/session.cjs');
const fail=safeCode=>{throw Object.assign(Error(safeCode),{safeCode});};
const list=a=>Array.isArray(a)&&a.length>=1&&a.length<=8&&a.every(s=>
  typeof s==='string'&&s.length<=100&&s.trim()&&s.trim()===s&&!/[\x00-\x1f]/.test(s));
function validate(x){
  return !!x&&['bulk','brief','delta'].includes(x.op)&&!(x.op!=='bulk'&&x.columns)&&Object.keys(x).every(k=>k==='activeOnly'?x.op==='brief'&&typeof x.activeOnly==='boolean':k==='summary'?x.op==='delta'&&typeof x.summary==='boolean'&&!(x.summary&&x.offset):['op','contains','columns','offset','page'].includes(k))&&
    [x.page,x.offset].every(n=>n===undefined||Number.isSafeInteger(n)&&n>=0)&&
    (x.contains===undefined||list(x.contains))&&
    (x.columns===undefined||list(x.columns)&&new Set(x.columns).size===x.columns.length&&
      x.columns.every(c=>!/비밀번호|암호|인증|password|passcode|비밀키/i.test(c.replace(/\s/g,''))));
}

// One DOM pass per loaded document. The hidden iframe of an inactive service
// tab is a snapshot. Hidden cells within that document are never search data.
function scan({origin,contains=[],columns=[],op,activeOnly}){
  if(location.origin!==origin)return {state:'unavailable'};
  let active=true;
  for(let win=window;win!==win.top;win=win.parent){
    const el=win.frameElement;
    if(!el)return {state:'unavailable'};
    const r=el.getBoundingClientRect();
    if(el.ownerDocument.elementFromPoint(r.x+r.width/2,r.y+r.height/2)!==el)active=false;
  }
  if((op==='delta'||activeOnly)&&!active)return {active,state:'inactive'};
  // Chromium gives display:none iframe documents no layout boxes. Inspect
  // their own style tree without activating the tab or including hidden text.
  const hasLayout=document.documentElement.checkVisibility();
  const memo=new WeakMap();
  function visible(n){
    if(!n)return true;
    if(memo.has(n))return memo.get(n);
    const style=getComputedStyle(n);
    const ok=!n.matches('[hidden],[aria-hidden=true],script,style,template')&&
      style.display!=='none'&&style.visibility==='visible'&&style.opacity!=='0'&&
      style.contentVisibility!=='hidden'&&visible(n.parentElement);
    memo.set(n,ok);
    return ok;
  }
  if(document.readyState==='loading'||[...document.querySelectorAll('input[type=password],[aria-busy=true],.cl-loadmask')].some(visible))
    return {active,state:'unavailable'};
  const clean=s=>s.normalize('NFC').replace(/\s+/g,' ').trim();
  function text(n){
    if(hasLayout&&!n.querySelector('[aria-hidden=true],[hidden]'))return clean(n.innerText||'');
    const walker=document.createTreeWalker(n,NodeFilter.SHOW_TEXT),parts=[];
    for(let t=walker.nextNode();t;t=walker.nextNode())if(visible(t.parentElement))parts.push(t.data);
    return clean(parts.join(''));
  }
  const terms=contains.map(t=>clean(t).toLowerCase());
  const items=[];
  let tables=0,skipped=0,read=0,invalid=0;
  for(const table of document.querySelectorAll('table,[role=grid],[role=table]')){
    if(!visible(table)||table.querySelector('table,[role=grid],[role=table],input[type=password]'))continue;
    const rows=[...table.querySelectorAll('tr,[role=row]')].filter(visible);
    if(!rows.length)continue;
    const cells=r=>[...r.querySelectorAll('th,td,[role=columnheader],[role=cell],[role=gridcell]')];
    const head=cells(rows[0]),labels=head.map(c=>visible(c)&&c.matches('th,thead td,[role=columnheader]')?text(c):'');
    const title=labels.findIndex(l=>/^(문서)?제목$/.test(l));
    if(title<0||!labels.some(l=>/문서|기관|등록일|기안|시행|발신|수신|공람|결재|접수|진행상태|제출|발송|저장일자/.test(l))&&
      !table.querySelector('a.ellipsisTitle,a[title*="문서열기"]'))continue;
    const positions=columns.map(k=>labels.indexOf(k));
    const aligned=line=>line.length===head.length&&line.every((c,i)=>
      [c.rowSpan,c.colSpan,c.getAttribute('aria-colspan'),c.getAttribute('aria-rowspan')].every(v=>v==null||Number(v)===1)&&
      c.getAttribute('aria-colindex')===head[i].getAttribute('aria-colindex'));
    if(!aligned(head)||[title,...positions].some(i=>i<0||labels.lastIndexOf(labels[i])!==i)){skipped++;continue;}
    tables++;
    const number=labels.findIndex(l=>/^(생산문서번호|문서번호|시행번호)$/.test(l));
    const sender=labels.findIndex(l=>/^(발신기관|발신처|발신기관명|발송기관|발신부서|기안\(발송\)부서)$/.test(l));
    for(const row of rows.slice(1)){
      const line=cells(row);
      if(rows.length===2&&line.length===1&&line[0].colSpan===head.length&&
        /^(조회된|등록된|검색된)?(자료|데이터|문서|내역|결과)(이|가)없습니다[.!]?$/.test(text(line[0]).replace(/\s/g,'')))continue;
      if(!aligned(line)||[title,...positions].some(i=>!visible(line[i]))){invalid++;continue;}
      // Resolve only fields needed for matching or output. Keep the cache local to this row.
      const values=[];
      const value=i=>i<0?'':values[i]??=(visible(line[i])?text(line[i]):'');
      const name=value(title);
      if(!name||name.length>500||positions.some(i=>value(i).length>500)){invalid++;continue;}
      read++;
      if(terms.length&&!line.some((_,i)=>{
        const cell=value(i).toLowerCase();
        return terms.some(term=>cell.includes(term));
      }))continue;
      const item={title:name};
      if(value(number)&&value(number).length<=100)item.number=value(number);
      if(value(sender)&&value(sender).length<=120)item.sender=value(sender);
      if(columns.length)item.values=positions.map(value);
      if(op==='brief'||op==='delta'){
        const field=pattern=>value(labels.findIndex(l=>pattern.test(l)));
        const status=field(/^(진행상태|처리상태|결재상태|공람상태)$/).replace(/\s*\([^)]*\)\s*$/,'').trim();
        const due=field(/^(제출기한|제출마감일|처리기한|마감일)$/);
        const saved=field(/^저장일자$/);
        if(op==='delta'){
          item.revision=[saved,field(/^(수정일시|수정일자|최종수정일|변경일시)$/),field(/^(첨부|붙임|첨부파일수)$/),
            [...row.querySelectorAll('img[alt*="첨부"]')].filter(visible).map(n=>n.alt.slice(0,50))];
        }
        const flags=[];
        if(/반려|보완|중단|재검토/.test(status))flags.push('재검토');
        if(/정정|변경|취소/.test(item.title))flags.push('변경 확인');
        if(due||/제출|회신|취합|신청/.test(item.title))flags.push('기한 확인');
        if(saved)flags.push('임시저장');
        if(status)item.status=status.slice(0,40);
        if(due)item.due=due.slice(0,48);
        if(flags.length)item.review=flags;
      }
      items.push(item);
    }
  }
  return {active,state:tables?'snapshot':skipped?'columnsUnavailable':'noList',read,skipped,invalid,items};
}

// Session-local keys and fingerprints only. Keep history across handler reloads,
// but never infer deletion or completion from a row leaving the loaded view.
const {createHmac,randomBytes}=require('node:crypto');
const pages=globalThis[Symbol.for('gwork.edufine.delta')]??=new WeakMap();
function delta(page,frames,urls,input,results){
  if(!pages.has(page))pages.set(page,{secret:randomBytes(32),ids:new WeakMap(),next:0,history:new Map()});
  const state=pages.get(page);
  const hash=value=>createHmac('sha256',state.secret).update(JSON.stringify(value)).digest('base64url').slice(0,22);
  const filter=hash([...new Set((input.contains||[]).map(s=>s.normalize('NFC').replace(/\s+/g,' ').toLowerCase()))].sort());
  const coverage=[],changes=[],observed=new Map(),scopes=[];
  let added=0;
  const candidates=new Map();
  for(const [frame,{items=[],...info}] of results.entries()){
    if(info.active===false||info.state==='noList')continue;
    coverage.push({frame,...info});
    if(!info.active||info.state!=='snapshot')continue;
    const f=frames[frame];
    if(!state.ids.has(f))state.ids.set(f,++state.next);
    const scope=hash([state.ids.get(f),urls[frame]]);
    scopes.push(scope);
    for(const {number,sender,...item} of items){
      const key=hash([scope,number,sender,item.title]);
      candidates.set(key,candidates.has(key)?null:{...item,frames:[frame]});
    }
  }
  for(const [key,item] of candidates){
    if(!item)continue;
    const fingerprint=hash([item.status,item.due,item.review,item.revision]);
    delete item.revision;
    observed.set(key,fingerprint);
    const previous=state.history.get(filter+key);
    if(previous===fingerprint)continue;
    if(!previous)added++;
    changes.push({key,change:previous?'changed':'new',...item});
  }
  const ambiguous=candidates.size-observed.size;
  const needsInspection=!!ambiguous||!scopes.length||coverage.some(f=>f.state!=='snapshot'||f.invalid||f.skipped);
  const signature=hash([filter,coverage,scopes,[...observed]]);
  const offset=input.offset??0;
  if(offset&&(state.pending?.signature!==signature||state.pending.offset!==offset))
    fail('DOCUMENT_REFRESH_UNVERIFIED');
  const items=input.summary?[]:changes.slice(offset,offset+16),nextOffset=offset+items.length;
  const truncated=!input.summary&&nextOffset<changes.length;
  state.pending=truncated?{signature,offset:nextOffset}:undefined;
  if(!truncated){
    for(const [key,value] of observed){
      state.history.delete(filter+key);
      state.history.set(filter+key,value);
    }
    while(state.history.size>8192)state.history.delete(state.history.keys().next().value);
  }
  return {scope:'loaded',coverage,items,total:changes.length,summary:{observed:observed.size,added,changed:changes.length-added,ambiguous},
    needsInspection,truncated,...(truncated?{nextOffset}:{})};
}

async function run({page,origin,input,check}){
  if(!validate(input)||origin!==origins.edufine)fail('PORTAL_INPUT_INVALID');
  await check();
  const frames=()=>page.frames().filter(f=>allowed(f,origin));
  const snapshot=frames(),urls=snapshot.map(f=>f.url());
  const results=await Promise.all(snapshot.map(f=>f.evaluate(scan,{...input,origin}).catch(()=>({state:'unavailable'}))));
  await check();
  const current=frames();
  if(current.length!==snapshot.length||current.some((f,i)=>f!==snapshot[i]||f.url()!==urls[i]))fail('DOCUMENT_REFRESH_UNVERIFIED');
  if(input.op==='delta')return delta(page,snapshot,urls,input,results);
  const coverage=[],matches=[],seen=new Map();
  for(const [frame,{items=[],...info}] of results.entries()){
    if(info.state==='noList'||info.state==='inactive')continue;
    coverage.push({frame,...info});
    for(const item of items){
      // Registration numbers can repeat across years. Preserve distinct titles
      // or conflicting states so stale data never hides a more recent record.
      const key=item.number&&item.sender&&JSON.stringify(item);
      if(key&&seen.has(key)){
        const entry=seen.get(key);
        if(!entry.frames.includes(frame))entry.frames.push(frame);
      }else{
        const entry={...item,frames:[frame]};
        if(key)seen.set(key,entry);
        matches.push(entry);
      }
    }
  }
  const active=new Set(coverage.filter(f=>f.active).map(f=>f.frame));
  matches.sort((a,b)=>Number(b.frames.some(i=>active.has(i)))-Number(a.frames.some(i=>active.has(i))));
  if(input.op==='brief')matches.sort((a,b)=>Number(!!b.review)-Number(!!a.review));
  const offset=input.offset??0,items=matches.slice(offset,offset+16),next=offset+items.length;
  return {scope:'loaded',coverage,columns:input.columns,items,total:matches.length,
    needsInspection:!coverage.some(f=>f.state==='snapshot'&&f.active)||coverage.some(f=>f.state!=='snapshot'||f.invalid||f.skipped),
    truncated:next<matches.length,...(next<matches.length?{nextOffset:next}:{})};
}
module.exports={validate,run};
