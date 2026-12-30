'use strict';

const {withStableTarget}=require('../../core/stable-target.cjs');
const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID,createHash } = require('node:crypto');
const origin = 'https://gwe.neis.go.kr';
const options = {timeout:4000};
const fail = safeCode => { throw Object.assign(new Error(safeCode), {safeCode}); };
const fields = ['textbox','searchbox','combobox','spinbutton','checkbox','radio'];
const navigation = ['link','menuitem','treeitem','tab'];
const containers = ['dialog','tabpanel','grid','table','region','group','navigation','tree','main'];
const extension=null;
const actions = {
  reportInfo:['dialog'],reportText:['dialog'],reportPdf:['dialog'],reportExcel:['dialog'],inspect:[], rows:[], fill:['textbox','searchbox','spinbutton'], digits:['textbox','spinbutton'], select:['combobox'], options:['combobox'], check:['checkbox','radio'],
  click:['button',...navigation], pdf:['button','link'],
  read:[...fields,'gridcell','cell','heading','status','button','link','option','columnheader'],
};
actions.assert = actions.read;
const object = x => x && Object.getPrototypeOf(x)===Object.prototype;
const keys = (x,set) => object(x) && Object.keys(x).every(k=>set.includes(k));
const label = x => typeof x==='string' && x.length>0 && x.length<=180 && x===x.trim() && !/[\x00-\x1f]|:\/\//.test(x);
const compact = s => s.normalize('NFKC').replace(/[\s\u200b-\u200f\ufeff]/g,'');
const protectedField = /비밀번호|암호|인증서|인증번호|인증코드|로그인|로그아웃|password|passcode|login|logout|sign(in|out)/i;
const forbidden = /상신(?!함)|승인|반려|결재(?!함|상태|선조회)|마감(?!관리|현황|여부|조회)|발송|전송|제출|전결|기결취소|권한부여|외부공유|업로드|실행|submit|approve|send/i;
const report = /^(결재|승인|상신)(내역|현황|상태)조회$/;
const basic = /^(조회|검색|메뉴검색|새로고침|목록|닫기|이전|다음|더보기|출력|미리보기|인쇄|보기|상세보기)$/;
const editing = /^(신청|신규|추가|편집|수정|임시저장|저장|삭제)$/;
const pdfLabel = /^(?:[가-힣]{0,12}(?:명령서|증명서|확인서|신청서))?PDF(\(P\)|파일|저장|파일로?저장|다운로드)?$/i;
const caption = name => compact(name).replace(/\(새창열[기림]\)$/,'');
const menuOnly = (role,text)=>(navigation.includes(role)||role==='button')&&
  /(?:메뉴|사항|현황|목록|함)(?:\d+단계(?:메뉴항목)?)?$/.test(text)&&
  !/취소|전송|발송|요청|제출|처리|저장|삭제|실행/.test(text);
const unsafe=(role,text)=>/(회수|취소|확인)(하기)?$/.test(text)||
  (forbidden.test(text)&&!report.test(text)&&!menuOnly(role,text));
const semesterAttendanceLabel='학기별과목출결마감(창의적체험활동제외)';
const semesterAttendancePattern=/^\s*학기별\s*과목\s*출결\s*마감\s*\(창의적체험활동제외\)\s*$/;
const semesterAttendanceLink=(step,modify)=>!modify&&step?.op==='click'&&step.role==='link'&&
  !step.row&&step.within?.role==='tabpanel'&&step.within.name==='선택됨, 과목별출결관리'&&
  compact(step.name)===semesterAttendanceLabel;
const permission=require('../../scripts/action-permission.cjs');
function guardLabel(name,op,role,modify,step) {
  const text=caption(name);
  if(protectedField.test(text)) fail('ACTION_PROTECTED');
  if(!['click','pdf'].includes(op)) return;
  if(semesterAttendanceLink(step,modify))return;
  if(modify&&step&&permission.eligible(step)){
    permission.requireGrant(step);
    return;
  }
  if(unsafe(role,text))fail('ACTION_FORBIDDEN');
  if(op==='pdf') { if(!pdfLabel.test(text))fail('ACTION_PDF_REQUIRED');return; }
  if(/^[가-힣]{0,12}(명령서|증명서|확인서|신청서)(출력|미리보기)$/.test(text)||basic.test(text)||report.test(text)||menuOnly(role,text)||/^(?:첫|마지막|이전|다음|\d+)페이지(?:범위)?$/.test(text))return;
  if(editing.test(text)){ if(!modify)fail('ACTION_MODIFY_REQUIRED');return; }
  if(role==='button'||/저장|삭제|취소|등록$|수정$|적용$|처리$|다운로드|변경$/.test(text))fail('ACTION_FORBIDDEN');
}

// The short form only builds a read-only watch. It has no authority to
// modify a field, choose among duplicates, or invent a missing label.
function normalizeInput(input){
  if(!object(input))return input;
  if(Object.hasOwn(input,'steps')){
    if(!Array.isArray(input.steps))return input;
    if(input.modify!==true&&!input.steps.some(s=>s?.op==='options'&&s.role===undefined||
      s?.op==='click'&&s.role==='combobox'))return input;
    return {...input,steps:input.steps.map(step=>{
      if(!object(step))return step;
      if(step.role==='combobox'&&step.op==='click')return {...step,op:'options'};
      if(step.op==='options'&&step.role===undefined)return {...step,role:'combobox'};
      if(input.modify!==true)return step;
      if(step.op==='click'&&step.role==='radio'&&!Object.hasOwn(step,'value')){
        if(label(step.name))guardLabel(step.name,'click','radio',true);
        return {...step,op:'check',value:true};
      }
      if(step.op==='fill'&&Object.hasOwn(step,'digits')&&!Object.hasOwn(step,'value')){
        const {digits,...rest}=step;
        step={...rest,op:'digits',value:digits};
      }
      if(step.role===undefined&&['digits','select'].includes(step.op))
        return {...step,role:actions[step.op][0]};
      return step;
    })};
  }
  if(!keys(input,['read','columns','refresh','table','group']))fail('ACTIONS_INVALID');
  const {read=[],columns,refresh,table,group}=input;
  if(!Array.isArray(read)||read.length>40||!read.every(label)||
    (columns===undefined&&(refresh!==undefined||table!==undefined||group!==undefined)))fail('ACTIONS_INVALID');
  const steps=read.map(name=>({op:'read',name}));
  if(columns!==undefined)steps.push({op:'rows',columns,...(table!==undefined?{within:{name:table}}:{}),...(group!==undefined?{group}:{})});
  if(refresh!==undefined)steps.push({op:'click',name:refresh});
  return {watch:true,steps};
}

function validateActions(input){
  input=normalizeInput(input);
  if(!keys(input,['steps','modify','watch'])||(![undefined,true,false].includes(input.modify))||
     ![undefined,true].includes(input.watch)||
     !Array.isArray(input.steps)||!input.steps.length||input.steps.length>40)fail('ACTIONS_INVALID');
  if(input.steps.length===1&&input.steps[0]?.op==='changes'&&keys(input.steps[0],['op'])&&!input.modify&&!input.watch)return input;
  if(input.steps.length===1&&!input.watch){
    const s=input.steps[0];
    if(extension&&object(s)&&extension.valid(s,input.modify))return input;
    if(s?.op==='endDisplay'&&!input.modify&&keys(s,['op']))return input;
  }
  for(const [index,step] of input.steps.entries()){
    if(!keys(step,['op','role','name','value','within','row','offset','contains','columns','group','fresh','details','expect'])||typeof step.op!=='string'||!Object.hasOwn(actions,step.op))fail('ACTION_INVALID');
    if(step.details!==undefined&&(step.op!=='inspect'||step.details!==true||step.within?.role!=='tabpanel'||
      !step.within.name?.startsWith?.('선택됨, ')||step.row||(input.watch&&!step.contains)))fail('ACTION_SCOPE_INVALID');
    const prev=input.steps[index-1];
    if(input.watch){
      const refresh=index===input.steps.length-1&&step.op==='click'&&prev?.op==='rows'&&
        [undefined,'button','link'].includes(step.role)&&label(step.name)&&/^(조회|검색|새로고침)$/.test(caption(step.name));
      if(input.modify||step.row||(!refresh&&!['inspect','read','rows'].includes(step.op))||
        (step.op==='rows'&&!step.columns))fail('WATCH_READ_ONLY');
    }
    if(step.fresh!==undefined&&(step.fresh!==true||step.row||prev?.op!=='click'||
      (step.op!=='rows'&&!(step.details&&step.contains&&prev.within?.role==='tabpanel'&&
        prev.within.name===step.within.name&&['button','link',undefined].includes(prev.role)&&!prev.row))||
      !/^(조회|검색|새로고침)$/.test(caption(prev.name))))fail('ACTION_REFRESH_INVALID');
    if(step.offset!==undefined&&(step.op!=='rows'||step.row||!Number.isSafeInteger(step.offset)||step.offset<0||step.offset>10000))fail('ACTION_INVALID');
    const {op,role,name,value,within,row,contains,columns,group}=step;
    if(op==='reportText'){
      if(role!=='dialog'||!label(name)||protectedField.test(compact(name))||!keys(step,['op','role','name','contains'])||
        !Array.isArray(contains)||!contains.length||contains.length>8||!contains.every(label))fail('REPORT_TARGET_INVALID');
      continue;
    }
    if(contains!==undefined&&(op!=='inspect'||!(label(contains)||
      (Array.isArray(contains)&&contains.length>=1&&contains.length<=8&&contains.every(label)))))fail('ACTION_INVALID');
    if(step.details&&contains!==undefined&&(!Array.isArray(contains)||new Set(contains.map(compact)).size!==contains.length||
      contains.some(s=>!compact(s)||protectedField.test(compact(s))||Object.hasOwn(Object.prototype,s))))fail('ACTION_SCOPE_INVALID');
    if(columns!==undefined&&(op!=='rows'||row||!Array.isArray(columns)||!columns.length||columns.length>8||
       new Set(columns).size!==columns.length||!columns.every(c=>label(c)&&!protectedField.test(compact(c)))))fail('ACTION_COLUMNS_INVALID');
    if(group!==undefined&&(!columns||typeof group!=='boolean'||(group&&step.offset!==undefined)))fail('ACTION_INVALID');
    if(step.expect!==undefined&&(!columns||group!==undefined||step.offset!==undefined||input.watch||
      !keys(step.expect,columns)||!Object.keys(step.expect).length||!Object.values(step.expect).every(label)))
      fail('ACTION_EXPECT_INVALID');
    if(within!==undefined&&(!keys(within,['role','name'])||!label(within.name)||protectedField.test(compact(within.name))||
      !(op==='rows'?[undefined,'grid','table']:containers).includes(within.role)))fail('ACTION_SCOPE_INVALID');
    if(row!==undefined&&(!Array.isArray(row)||row.length<1||row.length>8||!row.every(label)))fail('ACTION_ROW_INVALID');
    if(op==='inspect'||op==='rows'){if(role!==undefined||name!==undefined||value!==undefined)fail('ACTION_INVALID');continue;}
    const auto=role===undefined&&(op==='read'||(op==='click'&&!input.modify));
    if(!label(name)||(!actions[op].includes(role)&&!auto))fail('ACTION_TARGET_INVALID');
    guardLabel(name,op,role??'link',input.modify,step);
    if(['fill','digits','select','check'].includes(op)&&!input.modify)fail('ACTION_MODIFY_REQUIRED');
    if(op==='digits'&&(typeof value!=='string'||!/^\d{1,16}$/.test(value)))fail('ACTION_VALUE_INVALID');
    if(op==='check'||(op==='assert'&&['checkbox','radio'].includes(role))){
      if(typeof value!=='boolean'||(role==='radio'&&!value&&op==='check'))fail('ACTION_VALUE_INVALID');
    }else if(['fill','digits','select','assert'].includes(op)){
      if(typeof value!=='string'||value.length>1000||/[\x00-\x1f]/.test(value)||(op==='select'&&!label(value)))fail('ACTION_VALUE_INVALID');
    }else if(value!==undefined)fail('ACTION_INVALID');
  }
  return input;
}

const visible = locator=>locator.filter({visible:true});
function named(scope,role,name){
  if(role===undefined)return visible(fields.map(r=>scope.getByRole(r,{name,exact:true})).reduce((a,b)=>a.or(b)));
  const exact=scope.getByRole(role,{name,exact:true});
  if(role!=='link')return visible(exact);
  const pattern=new RegExp('^\\s*'+name.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'\\s*$');
  return visible(exact.or(scope.locator('a:not([role]),a[role=link]').filter({hasText:pattern})));
}
const official = url=>{if(new URL(url).origin!==origin)fail('ACTION_ORIGIN_INVALID');};
async function unique(target,scope,name){
  // Callers already filter visible nodes. Wait only when none are ready.
  let count=await target.count();
  if(!count){
    await target.first().waitFor({state:'visible',...options}).catch(()=>fail('ACTION_NOT_FOUND'));
    count=await target.count();
    if(!count)fail('ACTION_NOT_FOUND');
  }
  if(count>1){
    // A button and its presentation-only nested anchor can share a label.
    if(scope&&count===2&&await target.evaluateAll(([a,b])=>
      a.matches('button,[role=button]')&&a.contains(b)&&b.matches('a:not([href]):not([onclick]):not([aria-label])'))){
      return unique(named(scope,'button',name));
    }
    // Some NEIS tabs have a link wrapper and a link caption. Distinct siblings remain ambiguous.
    if(count===2){
      const nested=await target.evaluateAll(([outer,inner])=>{
        const link=n=>n.matches('a,[role=link]');
        if(!link(outer)||!link(inner)||!outer.contains(inner))return false;
        const clean=n=>n.innerText.trim().replace(/\s+/g,' ');
        return clean(outer)===clean(inner)&&outer.querySelectorAll('a,[role=link],button,input,[role=button]').length===1&&
          !inner.hasAttribute('onclick')&&!inner.hasAttribute('href')&&!inner.hasAttribute('formaction')&&
          !outer.closest('form,[role=dialog],[role=alertdialog]')&&!!outer.closest('[role=tabpanel]');
      });
      if(nested)return target.first();
    }
    const found=await target.evaluateAll(nodes=>[...new Set(nodes.map(el=>el.getAttribute('role')||
      ({A:'link',BUTTON:'button',INPUT:({radio:'radio',checkbox:'checkbox'})[el.type]||'textbox',SELECT:'combobox',
        TEXTAREA:'textbox',TABLE:'table',TR:'row'})[el.tagName]))]);
    const roles=found.filter(r=>[...containers,...actions.read,...actions.click,'row'].includes(r));
    throw Object.assign(new Error('ACTION_AMBIGUOUS'),{safeCode:'ACTION_AMBIGUOUS',hint:{count,roles}});
  }
  return target;
}
async function scopeFor(page,{op,within,row}){
  let scope=page;
  if(op==='rows'&&!within?.role){
    const filter=within?{name:within.name,exact:true}:{};
    scope=await unique(visible(page.getByRole('grid',filter).or(page.getByRole('table',filter))));
  }else if(within){
    const root=named(page,within.role,within.name);
    scope=await unique(root);
  }
  if(row){
    let rows=visible(scope.getByRole('row'));
    for(const value of row){
      const cell=visible(page.getByRole('gridcell').or(page.getByRole('cell'))).filter({hasText:
        new RegExp('^\\s*'+value.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'\\s*$')});
      rows=rows.filter({has:cell});
    }
    scope=await unique(rows);
  }
  return scope;
}

const panelOptions=(step,button)=>({wanted:step.contains,protectedSource:protectedField.source,button});
const {panelDetails}=require('./panel.cjs');
async function inspect(scope,contains){
  const meta=await visible(scope.locator('button,a,input,textarea,select,h1,h2,h3,table,[role]')).evaluateAll((nodes,keyword)=>{
    const controls=[];
    for(const n of nodes){
      if(n.closest('[data-neis-control]')||n.getRootNode().host?.hasAttribute('data-neis-control'))continue;
      if(n.closest('tr,[role=row],[role=gridcell],[role=cell],form[autocomplete=off] input[type=password]') ||
        ['hidden','password','file'].includes(n.type))continue;
      const role=n.getAttribute('role')||({TABLE:'table',BUTTON:'button',A:'link',TEXTAREA:'textbox',SELECT:'combobox',
        H1:'heading',H2:'heading',H3:'heading',INPUT:({checkbox:'checkbox',radio:'radio',number:'spinbutton',search:'searchbox'})[n.type]||'textbox'})[n.tagName];
      const labelledBy=(n.getAttribute('aria-labelledby')||'').split(/\s+/).map(id=>id&&document.getElementById(id)?.innerText).filter(Boolean).join(' ');
      const name=(labelledBy||n.getAttribute('aria-label')||n.labels?.[0]?.innerText||n.caption?.innerText||
        (['button','tab','link','heading','treeitem','menuitem','columnheader','option'].includes(role)?n.innerText:'')||n.title||'').trim();
      if(role&&name&&name.length<=100&&(!keyword||keyword.some(term=>name.includes(term))))controls.push({role,name});
      if(controls.length>=120)break;
    }
    return controls;
  },typeof contains==='string'?[contains]:contains);
  return meta.filter(({role,name})=>[...containers,...fields,...navigation,'button','heading','columnheader','option'].includes(role)&&!protectedField.test(compact(name)));
}

const {projectRows}=require('../../core/table.cjs');

async function saveReport(page,target,outputDir,excel=false){
  if(!outputDir||!path.isAbsolute(outputDir))fail('ACTION_OUTPUT_REQUIRED');
  const download=await require('../../core/native-downloads.cjs').capture(page,{target,origin});
  official(download.url());
  const stream=await download.createReadStream();
  let length=0;const parts=[];
  for await(const part of stream){
    length+=part.length;
    if(length>25*1024*1024)fail('ACTION_PDF_INVALID');
    parts.push(part);
  }
  const data=Buffer.concat(parts);
  const {matches}=require('../../core/file-formats.cjs');
  const ext=excel?(matches(data,'.xls')?'.xls':'.xlsx'):'.pdf';
  if(!matches(data,ext))fail(excel?'ACTION_EXCEL_INVALID':'ACTION_PDF_INVALID');
  const file=path.join(outputDir,randomUUID()+ext);
  await fs.writeFile(file,data,{flag:'wx',mode:0o600});
  return {[excel?'excelFile':'pdfFile']:file,bytes:length};
}

// Keep content and node identities in the page. An identical redraw still
// replaces cells or text nodes; changes to focus/selection alone do not count.
function watchRows(table,button){
  let previous,changedAt,completed=false,emptyNotice,initialNotice;
  const cells='td,[role=cell],[role=gridcell]';
  const snapshot=grid=>[...grid.querySelectorAll(cells)]
    .filter(el=>!el.closest('thead,[aria-hidden=true]')).flatMap(el=>[el,el.firstChild,el.textContent]);
  const visible=el=>el.getClientRects().length&&getComputedStyle(el).visibility==='visible'&&!el.closest('[aria-hidden=true]');
  const notice=grid=>[...grid.querySelectorAll('[role=status],[aria-live],.cl-nodata')]
    .find(el=>visible(el)&&/^(?:조회된?|검색된?)?(?:데이터|자료|결과|내역)(?:이|가)?없습니다[.]?$/.test(el.innerText.replace(/\s/g,'')));
  // Catch redraws and busy cycles that finish between two Playwright polls.
  // A page overlay can delay a read, but cannot certify this grid's refresh.
  const observer=new MutationObserver(records=>{
    for(const r of records){
      if(r.type==='attributes'){
        if(r.attributeName==='aria-busy'&&r.oldValue==='true'&&
          (r.target===table||r.target.matches('tbody,[role=rowgroup]'))&&r.target.getAttribute('aria-busy')!=='true')
          completed=true;
        else if(r.attributeName!=='aria-rowcount'||r.target!==table||r.oldValue==='0'||table.getAttribute('aria-rowcount')!=='0')continue;
      }else if(!(r.target.nodeType===1?r.target:r.target.parentElement)?.closest(cells)&&
        ![...r.addedNodes,...r.removedNodes].some(n=>n.matches?.(cells)||n.querySelector?.(cells)))continue;
      changedAt=performance.now();
    }
  });
  function start(e){
    if(e.isTrusted&&e.composedPath().includes(button)){
      previous=snapshot(table);
      initialNotice=emptyNotice=notice(table);
      observer.observe(table,{subtree:true,childList:true,characterData:true,
        attributeFilter:['aria-busy','aria-rowcount'],attributeOldValue:true});
      window.removeEventListener('click',start,true);
    }
  }
  window.addEventListener('click',start,true);
  return {
    stop:()=>{observer.disconnect();window.removeEventListener('click',start,true);},
    ready(grid){
      if(!previous)return false;
      const current=snapshot(grid);
      const busy=grid.closest('[aria-busy=true]')||grid.querySelector('[aria-busy=true]')||
        [...document.querySelectorAll('.cl-loadmask.cl-overlay')].some(el=>el.getClientRects().length&&getComputedStyle(el).visibility!=='hidden');
      if(previous.length!==current.length||current.some((item,i)=>item!==previous[i]))changedAt=performance.now();
      previous=current;
      const empty=current.length?undefined:notice(grid);
      if(empty&&empty!==emptyNotice)changedAt=performance.now();
      emptyNotice=empty;
      if(busy&&changedAt!==undefined)changedAt=performance.now();
      if(!current.length){
        const count=grid.getAttribute('aria-rowcount');
        if((count!==null&&count!=='0'&&count!=='1')||(!completed&&(!empty||empty===initialNotice)&&count!=='0'))return false;
      }
      return !busy&&changedAt!==undefined&&performance.now()-changedAt>=100;
    }
  };
}

async function awaitRefresh(scope,watch,beforeStep){
  const end=Date.now()+options.timeout;
  do{
    await beforeStep?.();
    const value=await scope.evaluate((el,w)=>w.ready(el),watch,options);
    if(value)return value;
    await new Promise(resolve=>setTimeout(resolve,50));
  }while(Date.now()<end);
  fail('ACTION_REFRESH_UNVERIFIED');
}

// One read-only checkpoint per page. Keep selectors and hashes, never cell
// contents or executable actions. A reload discards the previous document.
const checkpoints=new WeakMap(),tracked=new WeakSet();
const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('base64');
function compare(results,previous){
  const changes=[];
  const hashes=results.map((result,index)=>{
    const key=['rows','groups','controls'].find(k=>Array.isArray(result[k]));
    const items=result[key],meta={...result};
    if(key)delete meta[key];
    const prior=previous?.[index];
    const hash=digest(meta),list=items?.map(digest);
    if(prior){
      const changed=items?.flatMap((item,i)=>list[i]===prior.list[i]?[]:[[i,...(Array.isArray(item)?item:[item])]]);
      if(hash!==prior.hash||changed?.length||prior.list?.length!==list?.length){
        changes.push({index,...meta,...(key?{[key]:changed,length:list.length}:{})});
      }
    }
    return {hash,list};
  });
  return {hashes,changes};
}
async function runActions(page,input,options={}){
  input=normalizeInput(input);
  const {steps,watch}=validateActions(input);
  // In a host launched before named tabs acquired task lifetimes, this
  // module alone is hot-reloaded. Use the existing guard without re-login.
  if(options.beforeStep&&!options.taskManaged){
    const guard=globalThis[Symbol.for('gwork-helper.takeover.pages')]?.get(page)?.api;
    if(steps[0].op==='endDisplay'){
      await guard?.finishTask();
      return {ok:true,state:'idle',saved:false};
    }
    await guard?.startTask();
  }
  if(steps[0].op==='endDisplay')fail('ACTION_INVALID');
  const resume=steps[0].op==='changes';
  const sessionExtension=require('../../core/neis-extension.cjs');
  if(options.taskManaged&&options.beforeStep&&input.modify!==true&&!resume&&sessionExtension.enabled())
    await sessionExtension.extendSession(page,options.beforeStep);
  if(!watch&&!resume)return execute(page,input,options);
  if(!tracked.has(page)){
    page.on('framenavigated',frame=>{if(frame===page.mainFrame())checkpoints.delete(page);});
    tracked.add(page);
  }
  const click=steps.at(-1).op==='click'?steps.at(-1):null;
  const saved=checkpoints.get(page);
  const missing={ok:false,code:'CHECKPOINT_MISSING',changeAttempted:false};
  if(resume&&!saved)return missing;
  const reads=resume?saved.reads:steps.filter(s=>s!==click);
  if(!resume)checkpoints.delete(page);
  const initial=await execute(page,{steps:reads},options);
  if(!initial.ok)return initial;
  await options.beforeStep?.();
  const snapshot=compare(initial.results,resume?saved.hashes:null);
  if(resume&&checkpoints.get(page)!==saved)return missing;
  const current={reads,hashes:snapshot.hashes};
  checkpoints.set(page,current);
  if(resume)return {ok:true,changes:snapshot.changes,changeAttempted:false};
  if(!click)return initial;
  const after=await execute(page,{steps:[click,{...reads.at(-1),fresh:true},...reads.slice(0,-1)]},options);
  if(!after.ok)return after;
  await options.beforeStep?.();
  if(checkpoints.get(page)!==current)return missing;
  const delta=compare([...after.results.slice(2),after.results[1]],current.hashes);
  current.hashes=delta.hashes;
  return {...initial,completed:steps.length,changes:delta.changes};
}

// Resolve uniqueness, protection and the current value in one browser turn.
// A missing or ambiguous field still uses the normal waiting and diagnostic path.
function inspectTarget(target,read){
  if(Array.isArray(target)&&target.length!==1)return null;
  const el=Array.isArray(target)?target[0]:target;
  const a=el.closest('a[href]');
  if(location.origin!=='https://gwe.neis.go.kr'||
    el.closest('input[type=password],input[type=file],[autocomplete*=password],[autocomplete=one-time-code]')||
    (a&&a.origin!==location.origin&&!/^javascript:void\(0\);?$/.test(a.getAttribute('href'))))return {safe:false};
  if(read){
    const actual=el.hasAttribute('aria-checked')?el.getAttribute('aria-checked')==='true':
      el.type==='checkbox'||el.type==='radio'?el.checked:
      el.selectedOptions?.[0]?.textContent?.trim()??el.value??el.innerText.trim();
    return {safe:true,actual};
  }
  return {safe:true,tag:el.tagName,title:el.title,aria:el.getAttribute('aria-label'),text:el.innerText?.trim(),
    panelLink:el.matches('a,[role=link]')&&!el.closest('form,button,input,[role=button],[role=dialog],[role=alertdialog]')&&
      (!a||/^(?:#[^\s]*|javascript:void\(0\);?)$/i.test(a.getAttribute('href'))),
    fileLink:!!el.closest('a[download]')||/\.(pdf|xlsx?|hwpx?|odt|docx|pptx)$/i.test(el.closest('a[href]')?.pathname||''),
    submit:!!(el.form&&el.type==='submit'),role:el.getAttribute('role')||(['A','AREA'].includes(el.tagName)?'link':'button')};
}

async function execute(page,input,{outputDir,beforeStep,taskManaged}={}){
  const {steps,modify}=validateActions(input);
  const results=[];let changeAttempted=false,watch;
  const notices=[];
  const readOnly=taskManaged&&beforeStep&&!modify&&steps.every(s=>
    ['inspect','read','rows','assert','options'].includes(s.op)||
    (s.op==='click'&&(navigation.includes(s.role)||/^(조회|검색|새로고침)$/.test(s.name))));
  async function notice(){
    if(!readOnly||notices.length)return;
    const kind=await require('../../core/read-notice.cjs').clearReadNotice(page,beforeStep);
    if(kind)notices.push(kind);
  }
  async function release(){
    if(!watch)return;
    await watch.evaluate(w=>w.stop()).catch(()=>{});
    await watch.dispose().catch(()=>{});
    watch=undefined;
  }
  try{
    for(const step of steps){
      await beforeStep?.();
      official(page.url());
      const {op,role,name,value}=step;
      if(readOnly&&(!results.length||steps[results.length-1].op==='click'||op==='rows'||step.details))
        await notice();
      if(notices.includes('noRows')&&(op==='rows'||step.details||op==='click'))
        fail('QUERY_EMPTY_NOTICE');
      if(extension?.handles(op)){
        results.push(await extension.run(page,step,{execute,beforeStep,named,fail,attempt(){changeAttempted=true;}}));
        continue;
      }
      if(['reportExcel','reportPdf','reportText','reportInfo'].includes(op)){
        const dialog=await unique(named(page,'dialog',name));
        const element=await unique(visible(dialog.locator('iframe')));
        const f=await (await element.elementHandle(options)).contentFrame();
        const valid=()=>f&&f.url().split('?')[0]===origin+'/thirdparty/crownix/crownixhtml.jsp';
        if(!valid())fail(op==='reportPdf'?'ACTION_PDF_REQUIRED':'REPORT_TARGET_INVALID');
        if(op==='reportText'||op==='reportInfo'){
          if(op==='reportText'){
            // Use only the viewer's zoom, never the desktop or a download button.
            for(let i=0;i<3;i++){
              const size=await f.evaluate(()=>Number(document.body.innerText.match(/(\d+)%/)?.[1])||0);
              if(!size||size>=160||!await f.locator('canvas').count())break;
              const zoom=visible(f.locator('button[title="확대"],button[aria-label="확대"]'));
              if(await zoom.count()!==1)break;
              await beforeStep?.();
              if(!valid()||!await dialog.isVisible())fail('REPORT_CHANGED');
              await withStableTarget(page,zoom,options,target=>target.click(options));
              await f.waitForFunction(old=>Number(document.body.innerText.match(/(\d+)%/)?.[1])>old,size,{timeout:1200,polling:60})
                .catch(()=>fail('REPORT_INCOMPLETE'));
            }
          }
          const readerPath=require.resolve('./report-reader.cjs');
          delete require.cache[readerPath];
          const report=op==='reportText'?await require(readerPath).readReport(f,{beforeStep,expected:step.contains}):
            await f.evaluate(()=>({canvas:[...document.querySelectorAll('canvas')].map(n=>[n.width,n.height]),zoomLevel:document.body.innerText.match(/\d+%/)?.[0],zoom:[...document.querySelectorAll('button[title],button[aria-label]')].map(n=>n.title||n.getAttribute('aria-label')).filter(s=>/확대|축소|크기|비율/.test(s))}));
          await beforeStep?.();
          if(!valid()||!await dialog.isVisible())fail('REPORT_TARGET_INVALID');
          results.push(report);
          continue;
        }
        const excel=op==='reportExcel';
        const control=visible(f.locator(excel?'button[title="Microsoft Excel 파일로 저장"]':'button[title="PDF 파일로 저장"]'));
        if(!await control.count()){
          const menu=await unique(named(f,'button','저장'));
          await withStableTarget(page,menu,options,target=>target.click(options));
        }
        await beforeStep?.();
        if(!valid()||!await dialog.isVisible())fail('ACTION_PDF_REQUIRED');
        results.push(await saveReport(page,await unique(control),outputDir,excel));
        continue;
      }
      const scope=await scopeFor(page,step);
      if(op==='inspect'){
        const info=step.details&&step.contains?{}:{controls:await inspect(scope,step.contains)};
        if(step.details){
          const fresh=step.fresh?await awaitRefresh(scope,watch,beforeStep):null;
          if(fresh){
            await release();
            await beforeStep?.();
            if(fresh.observedJson)info.observedJson=fresh.observedJson;
          }
          const details=fresh?.details??await scope.evaluate(panelDetails,panelOptions(step),options);
          if(details?.error)fail(details.error);
          if(!details||(!step.contains&&protectedField.test(compact(details.lines.join(' ')))))fail('ACTION_PROTECTED');
          info.details=details;
        }
        if(step.row)info.checkboxes=await scope.evaluate(row=>[...row.querySelectorAll('[role=checkbox][aria-label]')].filter(n=>n.getClientRects().length).map(n=>({name:n.getAttribute('aria-label'),checked:n.getAttribute('aria-checked')})));
        results.push(info);continue;
      }
      if(op==='rows'){
        if(step.fresh){
          await awaitRefresh(scope,watch,beforeStep);
          await release();
          await beforeStep?.();
        }
        if(step.columns){
          const result=await scope.evaluate(projectRows,step,options);
          if(result.error)fail(result.error);
          results.push(result);
          continue;
        }
        const rows=step.row?[await scope.innerText(options)]:await visible(scope.getByRole('row'))
          .evaluateAll((nodes,start)=>nodes.slice(start,start+21).map(n=>n.innerText),step.offset??0);
        const info=await scope.evaluate(el=>({count:el.getAttribute('aria-rowcount'),cells:el.querySelectorAll('[role=gridcell],td').length,
          visibleRows:el.querySelectorAll('[role=row],tr').length,textLength:el.innerText.length}));
        results.push({info,rows:rows.slice(0,20).map(r=>r.slice(0,500)),truncated:rows.length>20||rows.some(r=>r.length>500)});
        continue;
      }
      const autoClick=op==='click'&&role===undefined;
      const semesterLink=semesterAttendanceLink(step,modify);
      let target=semesterLink?visible(scope.getByRole('link',{name:semesterAttendancePattern}).or(
        scope.locator('a:not([role]),a[role=link]').filter({hasText:semesterAttendancePattern}))):
        autoClick?actions.click.map(r=>named(scope,r,name)).reduce((a,b)=>a.or(b)):named(scope,role,name);
      let check=op==='read'?await target.evaluateAll(inspectTarget,true):null;
      if(!check){
        target=await unique(target,autoClick?scope:undefined,name);
        check=await target.evaluate(inspectTarget,op==='read'||op==='assert');
      }
      if(!check.safe)fail('ACTION_PROTECTED');
      official(page.url());
      let result={ok:true};
      if(op==='digits'&&await target.evaluate((el,v)=>typeof el.value==='string'&&/^[0-9.:/ -]+$/.test(el.value)&&el.value.replace(/\D/g,'')===v,value,options)){
        results.push({ok:true,unchanged:true});
        continue;
      }
      if(op==='options'){
        let list;
        if(check.tag==='SELECT'){
          list=target.locator('option:not([hidden])');
        }else{
          if(check.submit||!['DIV','SPAN','INPUT','BUTTON'].includes(check.tag))fail('ACTION_TARGET_INVALID');
          for(const text of [check.title,check.aria,check.text].filter(Boolean))guardLabel(text,'click','combobox',false);
          if(await target.getAttribute('aria-expanded')!=='true'){
            await beforeStep?.();
            await withStableTarget(page,target,options,node=>node.click(options));
          }
          const id=await target.getAttribute('aria-controls')||await target.getAttribute('aria-owns');
          const popup=id&&/^[a-zA-Z0-9_.:-]+$/.test(id)?page.locator('[id="'+id+'"]'):page.locator('[role=listbox]:not([role=listbox] [role=listbox])');
          list=visible((await unique(visible(popup))).getByRole('option'));
          await list.first().waitFor({state:'visible',...options});
        }
        const names=await list.evaluateAll(nodes=>nodes.slice(0,51).map(n=>(n.getAttribute('aria-label')||n.label||n.innerText||'').trim()));
        result={options:names.slice(0,50).filter(v=>label(v)&&!protectedField.test(compact(v))),more:names.length>50};
      }else if(op==='read'||op==='assert'){
        const actual=check.actual;
        if(op==='assert'&&actual!==value)fail('ACTION_ASSERTION_FAILED');
        if(op==='read')result={value:typeof actual==='string'?actual.slice(0,1000):actual};
      }else if(op==='click'||op==='pdf'){
        if(op==='click'&&(check.fileLink||/^(?:파일)?(?:다운로드|내려받기|엑셀저장|엑셀다운로드|PDF저장)$/i.test(compact(name))))fail('QUIET_DOWNLOAD_UNAVAILABLE');
        if(autoClick){
          if(!actions.click.includes(check.role)||(steps[results.length+1]?.fresh&&!['button','link'].includes(check.role)))fail('ACTION_TARGET_INVALID');
          guardLabel(name,op,check.role,modify);
          target=target.and(named(scope,check.role,name));
        }
        const permitted=modify&&permission.eligible(step);
        if(permitted&&(check.role!==role||![check.aria,check.text].some(t=>t&&caption(t)===caption(name))))fail('ACTION_LABEL_MISMATCH');
        if(semesterLink&&(!check.panelLink||check.role!=='link'||check.submit||
          ![check.aria,check.text].some(text=>text&&compact(text)===semesterAttendanceLabel)))fail('ACTION_FORBIDDEN');
        const viewer=op==='click'&&name==='조회'&&(role??check.role)==='button'&&
          check.text?.trim()==='조회'&&check.aria?.trim()==='조회'&&check.title==='외부 뷰어 실행(새 창)'&&!check.submit;
        for(const text of [viewer?'':check.title,check.text,check.aria].filter(Boolean)){
          if(permitted&&caption(text)!==caption(name))fail('ACTION_LABEL_MISMATCH');
          if(semesterLink&&compact(text)===semesterAttendanceLabel)continue;
          if(protectedField.test(compact(text))||(!permitted&&unsafe(role??check.role,caption(text))))fail('ACTION_FORBIDDEN');
          if(editing.test(caption(text))&&caption(text)!==caption(name))fail('ACTION_LABEL_MISMATCH');
        }
        if(check.submit&&!permitted&&!basic.test(caption(name))&&!report.test(caption(name))&&!editing.test(caption(name)))fail('ACTION_FORBIDDEN');
        if(op==='pdf')result=await saveReport(page,target,outputDir);
        else {
          if(editing.test(caption(name)))changeAttempted=true;
          const next=steps[results.length+1];
          if(next?.fresh){
            const grid=await scopeFor(page,next);
            const button=await target.elementHandle(options);
            try{watch=next.details?await grid.evaluateHandle(panelDetails,panelOptions(next,button),options):
              await grid.evaluateHandle(watchRows,button,options);}
            finally{await button.dispose();}
          }
          await withStableTarget(page,target,options,node=>{
            if(permitted){permission.requireGrant(step,true);changeAttempted=true;}
            return node.click(options);
          });
        }
      }else{
        changeAttempted=true;
        if(op==='fill')await withStableTarget(page,target,options,node=>node.fill(value,options));
        if(op==='digits')await withStableTarget(page,target,options,async node=>{
          await node.click(options);
          await node.selectText(options);
          await beforeStep?.();
          if(!await node.evaluate(el=>el===document.activeElement))fail('ACTION_FOCUS_LOST');
          await node.evaluate((el,text)=>{
            const data=new DataTransfer();
            data.setData('text/plain',text);
            el.dispatchEvent(new ClipboardEvent('paste',{clipboardData:data,bubbles:true,cancelable:true}));
          },value);
          await node.evaluate(el=>el.blur());
          if((await node.inputValue(options)).replace(/\D/g,'')!==value)fail('ACTION_ASSERTION_FAILED');
        });
        if(op==='check')await withStableTarget(page,target,options,async node=>{
          const checked=await node.getAttribute('aria-checked');
          if(checked===null)return node.setChecked(value,options);
          if(checked!==String(value))await node.click(options);
          await target.and(page.locator('[aria-checked="'+value+'"]')).waitFor({state:'visible',...options})
            .catch(()=>fail('ACTION_ASSERTION_FAILED'));
        });
        if(op==='select'){
          if(check.tag==='SELECT'){
            await uniqueOption(target,value);
            await withStableTarget(page,target,options,node=>node.selectOption({label:value},options));
          }else{
            if(await target.getAttribute('aria-expanded')!=='true')await withStableTarget(page,target,options,node=>node.click(options));
            const option=await unique(named(page,'option',value));
            official(page.url());
            await withStableTarget(page,option,options,node=>node.click(options));
          }
        }
      }
      official(page.url());
      results.push(result);
    }
    if(readOnly&&steps.at(-1)?.op==='click')await notice();
    if(notices.includes('noRows')&&steps.at(-1)?.op==='click')
      return {ok:false,completed:results.length,results,changeAttempted,notices,code:'QUERY_EMPTY_NOTICE'};
    return {ok:true,completed:results.length,results,changeAttempted,...(notices.length?{notices}:{})};
  }catch(error){
    if(error.safeCode==='ACTION_REFRESH_UNVERIFIED'&&readOnly&&!notices.length){
      try{await notice();if(notices.includes('noRows'))fail('QUERY_EMPTY_NOTICE');}
      catch(e){error=e;}
    }
    return {ok:false,completed:results.length,failedIndex:results.length,results,changeAttempted,...(notices.length?{notices}:{}),
      code:error.safeCode||'ACTION_UNVERIFIED',...(error.hint?{hint:error.hint}:{})};
  }finally{await release();}
}
async function uniqueOption(target,value){
  if(await target.getByRole('option',{name:value,exact:true}).count()!==1)fail('ACTION_OPTION_UNVERIFIED');
}
module.exports={normalizeInput,validateActions,runActions,watchDecision:op=>op==='click'||!!extension?.watch(op)};
