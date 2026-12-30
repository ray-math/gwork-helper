#!/usr/bin/env node
'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {execFileSync}=require('node:child_process');
const ROOT=path.resolve(__dirname,'..');
const {getRuntimeStateRoot}=require('./runtime-state.cjs');
const {acquireQueue}=require('./session-queue.cjs');
const {recordSessionQuarantine}=require('./session-state.cjs');
const fail=code=>{throw Object.assign(new Error(code),{safeCode:code});};
function privateRunsRoot(){
 const localAppData=process.env.LOCALAPPDATA;
 if(localAppData&&path.isAbsolute(localAppData)&&!localAppData.startsWith('\\\\')){
  return path.join(localAppData,'gwork-helper','private','runs');
 }
}
function createPrivateRunDirectory(id){
 const root=privateRunsRoot();
 if(!root)fail('PRIVATE_RUN_DIRECTORY_UNAVAILABLE');
 const directory=path.join(root,id);
 try{
  execFileSync(process.env.NEIS_POWERSHELL_EXE||'powershell.exe',[
   '-NoLogo','-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',path.join(__dirname,'new-private-run.ps1'),'-RunDirectory',directory
  ],{windowsHide:true,stdio:'ignore',timeout:10000});
 }catch{fail('PRIVATE_RUN_DIRECTORY_UNAVAILABLE');}
 return directory;
}
function hasLocalPermission(root=ROOT){
 try{const consent=JSON.parse(fs.readFileSync(path.join(root,'private','consent.json'),'utf8').replace(/^\uFEFF/,''));return consent.browserPermissions?.some(p=>p.permission==='local-network-access'&&p.origin==='https://gwe.eduptl.kr'&&p.scope==='independent-temporary-headless-context'&&p.reuseConsent===true)===true;}catch{return false;}
}

const {controller,listen,send}=require('./shared-session.cjs');
const {readNavigation}=require('./navigation-history.cjs');
const endpoint=id=>path.join(privateRunsRoot(),'session-'+id+'.json');
function active(){
  const file=path.join(getRuntimeStateRoot(ROOT),'private','runner.lock');
  if(!fs.existsSync(file))return;
  const {id,pid}=JSON.parse(fs.readFileSync(file,'utf8'));
  if(!/^[\da-f-]{36}$/.test(id)||!Number.isSafeInteger(pid)||pid<=0)fail('LOCK_UNAVAILABLE');
  try{process.kill(pid,0);}catch(e){
    if(e.code==='ESRCH')return;
    if(['EPERM','EACCES'].includes(e.code))fail('HOST_PERMISSION_REQUIRED');
    fail('LOCK_UNAVAILABLE');
  }
  const address=endpoint(id);
  if(!fs.existsSync(address))fail('SESSION_STARTING');
  return address;
}
// Wait only before the first send. A second login or a replay after a lost
// reply would risk interrupting another user action.
async function waitForSession(probe=active,limit=45000){
  const until=Date.now()+limit;
  let starting=false;
  for(;;){
    try{
      const file=probe();
      if(starting&&!file)fail('SESSION_START_FAILED');
      return file;
    }catch(e){
      if(e.safeCode!=='SESSION_STARTING'||Date.now()>=until)throw e;
      starting=true;
      await new Promise(resolve=>setTimeout(resolve,150));
    }
  }
}
// A portal logout may close its own page. Only the last dedicated page
// owns the lifetime of the host. Allow a replacement popup to arrive.
function waitForLastPage({browser,context}){
  return new Promise(resolve=>{
    let timer,done=false;
    function finish(){
      if(done)return;
      done=true;
      clearTimeout(timer);
      browser.off('disconnected',finish);
      context.off('close',finish);
      context.off('page',watch);
      resolve();
    }
    function check(){
      if(done||context.pages().some(p=>!p.isClosed()))return;
      clearTimeout(timer);
      timer=setTimeout(()=>{
        if(!context.pages().some(p=>!p.isClosed()))finish();
      },400);
    }
    function watch(page){
      clearTimeout(timer);
      if(page.isClosed())check();
      else page.once('close',check);
    }
    browser.once('disconnected',finish);
    context.once('close',finish);
    context.on('page',watch);
    context.pages().forEach(watch);
    if(!browser.isConnected())finish();
    else check();
  });
}
async function host(ready,command){
  if(!hasLocalPermission())fail('SETUP_REQUIRED');
  const transport='independent-headless';
  const lease=acquireQueue(ROOT,{operation:'show-main',transport,waitMs:1000});
  let session,stop;
  try{
    const runId='headless-'+new Date().toISOString().replace(/[:.]/g,'-')+'-'+crypto.randomUUID().slice(0,8);
    const outputDir=createPrivateRunDirectory(runId);
    session=await require('./headless-session.cjs').openMainDisplaySession({portalOnly:command==='show-portal'});
    const {main,browser}=session;
    const closed=waitForLastPage(session);
    const control=await require('./takeover.cjs').installTakeover(main||session.portal);
    if(command==='show-portal'){
      const shown=await require('./portal-actions.cjs').showHome(session);
      if(!shown.ok)fail(shown.code);
    }else if(command==='show-main')await session.showMain();
    if(main)await require('./track-navigation.cjs').track(main,ROOT,runId).initialize();
    stop=await listen(endpoint(lease.owner.id),controller(session,control,{root:ROOT,runId,outputDir}));
    if(!session.context.pages().length||!browser.isConnected())fail('SESSION_CLOSED');
    const shell=path.join(__dirname,'gwork-shell.ps1');
    if(fs.existsSync(shell)){
      const {context}=session,windows=new Set();
      let timer;
      const schedule=()=>{
        clearTimeout(timer);
        timer=setTimeout(()=>{
          if(!browser.isConnected())return;
          require('node:child_process').execFile('powershell.exe',
            ['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',shell,'-OwnerId',String(process.pid)],
            {windowsHide:true,timeout:15000},error=>{if(error)console.warn('GWORK_ICON_UNAVAILABLE');});
        },350);
      };
      // Background tabs share a window. Only rescan for a new native window.
      const observe=async page=>{
        let cdp;
        try{
          cdp=await context.newCDPSession(page);
          const {windowId}=await cdp.send('Browser.getWindowForTarget');
          if(windows.has(windowId))return;
          windows.add(windowId);
          schedule();
        }catch{if(!page.isClosed())schedule();}
        finally{await cdp?.detach().catch(()=>{});}
      };
      context.on('page',observe);
      context.pages().forEach(observe);
      schedule();
      closed.then(()=>{context.off('page',observe);clearTimeout(timer);});
    }
    ready({ok:true,connected:true,state:await control.state()});
    await closed;
    return {ok:true,connected:false};
  }catch(e){
    if(e.browserCloseCode||(e.authAttempted&&!e.timings?.loginMs))recordSessionQuarantine(ROOT,transport);
    throw e;
  }finally{
    try{stop?.();}
    finally{
      try{await session?.close();}
      catch(e){recordSessionQuarantine(ROOT,transport);throw e;}
      finally{lease();}
    }
  }
}
// Keep the chat identity local. Never fall back to someone else's tab.
function taskInput(action,arg,thread=process.env.CODEX_THREAD_ID||process.env.CODEX_SESSION_ID||process.env.GWORK_SESSION_ID){
  if(!thread)fail('TASK_ID_REQUIRED');
  const id='ai-'+crypto.createHash('sha256').update(thread).digest('hex').slice(0,24);
  return {id,action,...(action==='act'?{auto:true,request:arg}:action==='start'?{topic:arg}:
    action==='finish'?{verified:arg==='--verified'}:{})};
}
// Screen candidates only. A visible grid cannot prove there are no duplicates.
async function dateCandidates(date,controls,within,id,call){
  const grids=controls.filter(c=>['table','grid'].includes(c.role));
  const unknown={scope:'visible',needsInspection:true};
  if(grids.length!==1||controls.length>=120)return unknown;
  const {name,role}=grids[0];
  if(!name||/[\x00-\x1f]|:\/\//.test(name))return unknown;
  const request={steps:[{op:'rows',within:{role,name}},{op:'inspect',within,contains:name}]};
  try{require('./screen-actions.cjs').validateActions(request);}catch{return unknown;}
  const reply=await call({id,action:'act',request});
  if(!reply.ok)return {...unknown,code:reply.code};
  const [table,check]=reply.results;
  if(!check.controls.some(c=>c.role===role&&c.name===name))return unknown;
  const candidates=[],target=date.replaceAll('-','');
  let undated=0;
  for(const [index,row] of table.rows.entries()){
    const dates=[...row.matchAll(/(?<!\d)(20\d{2})(?:[-./년] *)?(\d{1,2})(?:[-./월] *)?(\d{1,2})(?!\d)/g)]
      .map(([,y,m,d])=>y+m.padStart(2,'0')+d.padStart(2,'0')).sort();
    if(!dates.length)undated++;
    else if(dates[0]<=target&&target<=dates.at(-1))candidates.push({index,times:row.match(/\b\d{1,2}:\d{2}\b/g)||[]});
  }
  return {scope:'visible',table:name,candidates,undated,truncated:table.truncated,
    ...(!candidates.length||undated||table.truncated?{needsInspection:true}:{})};
}
// Only replay navigation and verified reads for a newly assigned task.
async function lookup([topic,...names],call,root=ROOT,{prepare=false,date}={}){
  if(!topic||names.length>12)fail('LOOKUP_FIELDS_REQUIRED');
  const {validateActions}=require('./screen-actions.cjs');
  const memory=require('./form-memory.cjs');
  let reads=names.map(name=>({op:'read',name}));
  if(reads.length)validateActions({steps:reads});
  const begin=taskInput('start',topic);
  // Only current filter controls may be read from a warm panel. Never reuse list data.
  const filters=steps=>steps.length>0&&steps.every(s=>s.op==='read'&&/일자|기간|시작일|종료일|년월|연월|학년도|학기/.test(s.name));
  const conditions=!prepare&&!names.length&&filters(memory.loadForm({root,topic}).filter(memory.isRead));
  let start=await call(conditions?{...begin,conditions:true}:begin);
  if(conditions&&start.code==='TAB_INPUT_INVALID')start=await call(begin);
  if(!start.ok)return start;
  const {route,id,reused}=start;
  // A running host can predate the client's field vocabulary.
  const fields=start.fields?.length?start.fields:memory.loadForm({root,topic});
  if(prepare){
    if(reused||!route?.length)return {...start,fields,needsInspection:true,commonHints:require('./common-hints.cjs').commonHints(topic)};
    const panel=route.at(-1).name.replace(/ *[0-5]단계(?: 메뉴항목)?$/,'');
    if(panel!==topic)return {ok:false,needsInspection:true,code:'ROUTE_CHANGED'};
    const within={role:'tabpanel',name:'선택됨, '+panel};
    // Only navigate and read. Keep this task's tab for the duplicate check and any requested edits.
    const hints=memory.hints(fields);
    const edits=hints.filter(s=>!memory.isRead(s)).map(s=>[s.name,s.op,s.role]);
    const conditions=hints.filter(s=>s.op==='read'&&/일자|기간|시작일|종료일|년월|연월|학년도|학기/.test(s.name))
      .slice(0,8).map(s=>({...s,within}));
    const inspect={op:'inspect',within,...(!date?{contains:['신청','신규','조회','등록','추가','기간','일자','년월']}:{})};
    const reply=await call({id,action:'act',request:validateActions({steps:[...route,inspect,...conditions]})});
    if(!reply.ok)return {ok:false,code:reply.code,needsInspection:true,menu:topic};
    const controls=reply.results[route.length]?.controls||[];
    const buttons=[...new Set(controls.filter(c=>c.role==='button'&&c.name.length<=24&&/신청|신규|조회|등록|추가|기간|일자|년월/.test(c.name)).map(c=>c.name))].slice(0,12);
    return {ok:true,menu:topic,taskOpen:true,buttons,names:conditions.map(c=>c.name),
      ...(edits.length?{editHints:edits}:{}),
      ...(date?{screen:await dateCandidates(date,controls,within,id,call)}:{}),
      values:reply.results.slice(route.length+1).map(r=>r.value),
      ...(!conditions.length?{fields:controls.filter(c=>c.role!=='button').slice(0,10)}:{})};
  }
  if(!reads.length)reads=memory.hints(fields).filter(memory.isRead);
  if(!reused&&route?.length&&!reads.length&&/\d단계(?: 메뉴항목)?$/.test(route.at(-1).name)){
    const within={role:'tabpanel',name:'선택됨, '+route.at(-1).name.replace(/ *[0-5]단계(?: 메뉴항목)?$/,'')};
    const scan={op:'inspect',within,contains:['시작일','종료일','년월','연월']};
    const opened=await call({id,action:'act',request:validateActions({steps:[...route,scan]})});
    if(!opened.ok)return {...opened,needsInspection:true};
    const controls=opened.results.at(-1)?.controls||[];
    const dates=controls.filter(c=>['textbox','combobox','spinbutton'].includes(c.role)&&
      /^(?:(?:조회|신청)?기간 *)?(?:시작일자?|종료일자?|년월|연월)$/.test(c.name));
    const pair=dates.length===2&&dates.some(c=>c.name.includes('시작'))&&dates.some(c=>c.name.includes('종료'));
    const month=dates.length===1&&/[년연]월$/.test(dates[0].name);
    const hints=memory.hints(dates.map(({role,name})=>({op:'read',role,name})));
    if((!pair&&!month)||hints.length!==dates.length||controls.length>=120)
      return {ok:true,id,needsInspection:true,opened:true,controls:controls.slice(0,12)};
    const reply=await call({id,action:'act',request:validateActions({steps:hints.map(s=>({...s,within}))})});
    if(!reply.ok)return {...reply,needsInspection:true};
    const values=reply.results.map(item=>item?.value);
    if(values.length!==dates.length||values.some(v=>typeof v!=='string'||!v.trim()))
      return {ok:false,id,needsInspection:true,code:'DATE_FIELDS_UNVERIFIED'};
    const end=await call({id,action:'finish',verified:true});
    if(end.ok&&end.saved)memory.saveForm({root,topic,steps:hints});
    return {...end,names:hints.map(s=>s.name),values,elapsedMs:(opened.elapsedMs||0)+(reply.elapsedMs||0)};
  }
  if(reused||!route?.length||!reads.length||reads.length>12)
    return {...start,fields,needsInspection:true,commonHints:require('./common-hints.cjs').commonHints(topic)};
  if(start.warm){
    if(!conditions||!filters(reads)||route.at(-1).name.replace(/ *[0-5]단계(?: 메뉴항목)?$/,'')!==topic)
      return {ok:false,code:'ROUTE_CHANGED',needsInspection:true};
    reads=reads.map(step=>({...step,within:{role:'tabpanel',name:'선택됨, '+topic}}));
  }
  const offset=start.warm?0:route.length;
  const request=validateActions({steps:[...route.slice(0,offset),...reads]});
  let result=await call({id,action:'act',request});
  // A stale field is not a reason to navigate twice. Recover only learned
  // reads after the entire route succeeded, inside its selected panel.
  const missing=result.failedIndex-offset;
  let recovered=false;
  if(!names.length&&!result.ok&&result.code==='ACTION_NOT_FOUND'&&!result.changeAttempted&&result.state!=='paused'&&
     result.completed===result.failedIndex&&reads[missing]?.op==='read'){
    const within={role:'tabpanel',name:'선택됨, '+route.at(-1).name.replace(/ *[0-5]단계(?: 메뉴항목)?$/,'')};
    const key=s=>s.replace(/\s/g,'');
    const contains=[...new Set(reads.slice(missing).filter(s=>s.op==='read').map(s=>s.name[0]))];
    const inspect={op:'inspect',within,...(contains.length<=8?{contains}:{})};
    const scan=await call({id,action:'act',request:validateActions({steps:[inspect]})});
    if(!scan.ok)return {...scan,needsInspection:true};
    const controls=scan.results?.[0]?.controls||[];
    const retry=reads.map((step,i)=>{
      if(step.op!=='read')return step;
      if(i<missing)return {...step,within};
      const matches=controls.filter(c=>key(c.name)===key(step.name));
      if(matches.length!==1||controls.length>=120)return;
      const {role,name}=matches[0];
      const boolean=r=>r==='checkbox'||r==='radio';
      if(step.role&&boolean(step.role)!==boolean(role))return;
      const candidate={op:'read',name,role};
      if(memory.hints([candidate])[0]?.name!==name)return;
      return {...candidate,within};
    });
    if(retry.every(Boolean)){
      const reply=await call({id,action:'act',request:validateActions({steps:retry})});
      if(!reply.ok)return {...reply,needsInspection:true};
      reads=retry;
      result={...reply,elapsedMs:(result.elapsedMs||0)+(scan.elapsedMs||0)+(reply.elapsedMs||0)};
      recovered=true;
    }
  }
  if(!result.ok)return {...result,needsInspection:true};
  const labels=[],values=[];
  for(const [i,step] of reads.entries()){
    const item=result.results[(recovered?0:offset)+i];
    if(step.op==='read'){labels.push(step.name);values.push(item?.value);continue;}
    const panel=memory.panelValues(step,item?.details);
    if(!panel)return {ok:false,id,needsInspection:true,code:'PANEL_UNVERIFIED',labels:step.contains};
    labels.push(...step.contains);
    values.push(...panel);
  }
  if(!labels.length||labels.length!==values.length||values.some(v=>v==null||typeof v==='string'&&!v.trim()))
    return {ok:false,id,code:'FIELDS_UNVERIFIED',needsInspection:true,names:labels};
  const end=await call({id,action:'finish',verified:true});
  // The host does not record navigation from partially failed action groups.
  // Persist only if the previously verified route and field set still match.
  if(recovered&&end.ok&&end.state==='idle'&&end.saved===false&&
     JSON.stringify(require('./navigation-history.cjs').lookupRoute({root,topic}))===JSON.stringify(route)&&
     JSON.stringify(memory.loadForm({root,topic}))===JSON.stringify(fields)){
    end.saved=memory.saveForm({root,topic,steps:reads}).length>0;
  }
  if(end.saved&&!start.fields&&names.length)memory.saveForm({root,topic,steps:reads});
  return {...end,names:labels,values,elapsedMs:result.elapsedMs};
}
async function lookupSession(connect,probe=waitForSession,start=()=>require('./launch-host.cjs').launch('connect')){
  const existing=await probe();
  if(existing)return existing;
  if(!connect)fail('NO_SHARED_SESSION');
  const result=await start();
  if(result.code==='SESSION_STARTING')return await probe()||fail(result.code);
  if(!result.ok)fail(result.code||'SESSION_START_FAILED');
  return await probe()||fail('NO_SHARED_SESSION');
}
async function cli(args,ready){
  let [command,flag]=args;
  if(!command||(command==='lookup'&&!flag))
    return {ok:false,code:'TASK_REQUIRED',usage:'조회: lookup 업무명 (예: lookup 조퇴) / 입력 준비: prepare 업무명 --date YYYY-MM-DD'};
  const menuName=topic=>require('./common-hints.cjs').menuName(topic);
  if(command==='prepare'||command==='multi'){
    const date=args[3];
    if(command==='prepare'){
      if(!flag?.trim()||flag.startsWith('--')||!(args.length===2||args.length===4&&args[2]==='--date'))fail('LOOKUP_FIELDS_REQUIRED');
      if(date!==undefined&&(!/^20\d\d-\d\d-\d\d$/.test(date)||!Number.isFinite(Date.parse(date))||
        new Date(date).toISOString().slice(0,10)!==date))fail('INVALID_DATE');
    }
    const file=await waitForSession();
    if(!file)fail('NO_SHARED_SESSION');
    const topic=menuName(flag);
    if(command==='prepare')return lookup([topic],data=>send(file,'tab',data),ROOT,{prepare:true,date});
    const group=await require('./multi-lookup.cjs').multiLookup([topic,...args.slice(2)],{
      call:(service,data)=>send(file,service,data),taskInput,lookup,root:ROOT});
    return require('./batch-lookup.cjs').continueLookup(group,t=>lookup([t],d=>send(file,'tab',d)));
  }
  const primary=command==='main-act';
  if(primary)command='act';
  if(command==='map'&&args.length<=9){
    const index=readNavigation({root:ROOT});
    if(args.length>2){
      const topics=[...new Set(args.slice(1))];
      if(topics.some(s=>!s.trim()||s.startsWith('--')||s.length>64))fail('MAP_TOPICS_INVALID');
      const {findTopic}=require('./common-hints.cjs');
      return topics.map(topic=>({topic,...findTopic(topic,index)}));
    }
    if(flag==='--full')return index;
    if(flag!==undefined)return require('./common-hints.cjs').findTopic(flag,index);
    const {entries,history,...summary}=index;
    return {...summary,paths:entries.filter(e=>e.status==='active').map(e=>e.path)};
  }
  if(command==='batch'){
    const file=await waitForSession();
    if(!file)fail('NO_SHARED_SESSION');
    const {batchLookup,continueLookup}=require('./batch-lookup.cjs');
    const call=data=>send(file,'tab',data);
    return continueLookup(await batchLookup(args.slice(1).map(menuName),call,{taskInput,lookup,root:ROOT}),t=>lookup([t],call));
  }
  if(command==='lookup'&&['--edufine','--portal'].includes(flag)){
    if(args.length<3||args.length>4)fail('LOOKUP_FIELDS_REQUIRED');
    const file=await waitForSession();
    if(!file)fail('NO_SHARED_SESSION');
    return send(file,flag.slice(2),{op:'lookup',name:args[2],value:args[3]});
  }
  if(command==='lookup'){
    const connect=args[2]==='--connect'&&args.length===3;
    if(!flag?.trim()||flag.startsWith('--')||flag.length>64||/[\x00-\x1f]/.test(flag)||
       (!connect&&args.includes('--connect')))fail('LOOKUP_FIELDS_REQUIRED');
    const topic=menuName(flag);
    const file=await lookupSession(connect);
    const timing={scriptAt:Number(process.env.NEIS_LOOKUP_AT)||undefined,nodeAt:Math.round(performance.timeOrigin)};
    const response=await lookup(connect?[topic]:[topic,...args.slice(2)],async data=>{
      const before=performance.now();
      const result=await send(file,'tab',data);
      timing[data.action]=Math.round(performance.now()-before);
      return result;
    });
    timing.total=Math.round(performance.now());
    if(response.ok&&!response.needsInspection&&!process.env.NEIS_TIMINGS){
      const {names,values,saved}=response;
      return {ok:true,menu:topic,names,values,saved};
    }
    return {...response,timing};
  }
  let input;
  const service=['tab','portal','edufine'].includes(command);
  if((command==='act'||command==='draft-check'||service)&&flag==='--input=-'&&args.length===2){
    const raw=fs.readFileSync(0,'utf8');
    if(Buffer.byteLength(raw)>32768)fail('INPUT_TOO_LARGE');
    try{input=JSON.parse(raw.replace(/^\uFEFF/,''));}catch{fail('INVALID_JSON');}
    if(command==='draft-check')return require('../services/edufine/draft-check.cjs').review(input);
    input=command==='tab'?require('./shared-session.cjs').validateTab(input):service?require('./portal-actions.cjs').validate(input):require('./screen-actions.cjs').validateActions(input);
  }else if((command==='start'&&args.length===2)||
    (command==='finish'&&(args.length===1||(args.length===2&&flag==='--verified')))||
    (['task-status','task-pause','task-resume'].includes(command)&&args.length===1)){
    input=taskInput(command.replace(/^task-/,''),flag);
    command='tab';
  }else if(args.length!==1||!['show-main','show-portal','connect','status','map','pause','resume'].includes(command)){
    fail('UNKNOWN_COMMAND');
  }

  if(command==='act'&&!primary){input=taskInput('act',input);command='tab';}
  const launch=['show-main','show-portal','connect'].includes(command);
  const dispatch=file=>command==='show-portal'?send(file,'portal',{op:'showHome'}):send(file,command,input);
  const file=command==='act'||command==='tab'||service||launch?await waitForSession():active();
  if(file){
    const reply=await dispatch(file);
    // Older hosts did not support finish for explicitly named tabs.
    if(command==='tab'&&input.action==='finish'&&reply.code==='UNKNOWN_COMMAND')
      return send(file,'tab',{id:input.id,action:'act',request:{steps:[{op:'endDisplay'}]}});
    if(reply.ok&&command==='tab'&&input.action==='start'&&!reply.fields)
      reply.fields=require('./form-memory.cjs').loadForm({root:ROOT,topic:input.topic});
    if(reply.ok&&command==='tab'&&input.action==='start'&&!reply.route?.length)
      reply.commonHints=require('./common-hints.cjs').commonHints(input.topic);
    return reply;
  }
  if(command==='status')return {ok:true,connected:false};
  if(!launch)fail('NO_SHARED_SESSION');
  if(!ready)return require('./launch-host.cjs').launch(command);
  try{return await host(ready,command);}
  catch(error){
    // Another launcher can acquire the lock between the probe and host startup.
    if(error.code!=='QUEUE_WAIT_TIMEOUT')throw error;
    const winner=await waitForSession();
    if(!winner)throw error;
    return dispatch(winner);
  }
}
const loginHints=new Map([
  ['PORTAL_LOADING_TIMEOUT','포털 로딩이 끝나지 않았다. 네트워크와 인증 프로그램의 실행 상태를 확인한다.'],
  ['PORTAL_LOGIN_MISSING','인증서 로그인 버튼이 보이지 않는다. 포털 점검 안내와 로그인 화면을 확인한다.'],
  ['PORTAL_LOGIN_BLOCKED','포털 로그인 버튼이나 공지 창을 조작할 수 없다. 화면을 가린 안내와 브라우저 권한 요청을 확인한다.'],
  ['PORTAL_LOGIN_NOT_UNIQUE','로그인 버튼이 여러 개다. 포털 로그인 화면의 버튼 구성을 확인한다.'],
  ['PORTAL_NOTICE_CLOSE_NOT_UNIQUE','공지 닫기 버튼이 여러 개다. 공지 내용을 직접 확인한다.'],
  ['CERT_CLIENT_NOT_READY','인증서 선택 화면이 준비되지 않았다. 인증 프로그램 설치·실행 상태와 업무포털의 로컬 네트워크 접근 권한을 확인한다.'],
  ['CERT_MODAL_NOT_UNIQUE','인증서 창 한 개를 확인할 수 없다. 중복 창이나 닫힌 인증서 창이 있는지 확인한다.'],
  ['CERT_DISK_NOT_UNIQUE','하드디스크 버튼이 여러 개다. 인증서 저장 매체 선택 화면을 확인한다.'],
  ['CERT_LIST_EMPTY','인증서 목록이 비어 있다. 인증 프로그램 실행 상태와 하드디스크의 인증서 저장 위치를 확인한다.'],
  ['CERT_PASSWORD_INPUT_BLOCKED','인증서 암호 입력란을 확인할 수 없다. 키보드 보안 프로그램과 입력란을 가린 안내를 확인한다.'],
  ['CERT_CONFIRM_NOT_UNIQUE','인증서 확인 버튼 한 개를 확인할 수 없다. 인증서 선택 창의 버튼 구성을 확인한다.']
]);
// Normal replies stay compact. Never replay uncertain changes.
function guide(r,command,args=[]){
  if(r?.code==='VIEW_CHANGED')return {...r,next:'inspect',hint:'화면이 갱신됐다. 기존 조작을 반복하지 말고 같은 탭의 현재 메뉴·조건·반영 결과부터 읽는다.'};
  if(['EDUFINE_ACCOUNT_MISMATCH','EDUFINE_ACCOUNT_UNVERIFIED'].includes(r?.code))
    return {...r,next:'inspect',hint:'기존 전용 화면의 account로 본인 표시를 확인한다. 본인 확인 전 문서함 조회·입력을 보류하고 로컬 문서 작업을 계속한다.'};
  if(r?.code==='QUERY_EMPTY_NOTICE')return {...r,next:'inspect',hint:'자료 없음 안내를 닫았다. 조회를 다시 누르지 말고 현재 대상·기간·조건을 대조한다. 이전 표는 이번 결과로 쓰지 않는다.'};
  if(r?.ok&&typeof r.saved==='boolean'&&['lookup','finish','tab'].includes(command))
    r={...r,savedScope:'navigationOnly'};
  if(!r||Array.isArray(r)||r.ok&&!r.needsInspection||r.next)return r;
  const suggest=(next,hint)=>({...r,next,hint:r.hint||hint});
  const codes=[r.code,r.neis?.code,r.portal?.code,r.edufine?.code,...(Array.isArray(r.results)?r.results.map(x=>x?.code):[])];
  const loginFailure=codes.find(code=>loginHints.has(code));
  if(loginFailure)return suggest('inspect',loginHints.get(loginFailure));
  if(codes.includes('PORTAL_HOME_CLOSED'))return suggest('login','포털 홈만 닫혔다. 로그인 허용 범위에서 portal --input=-에 {"op":"restoreLogin"}을 한 번 보내고 작업 탭은 유지한다.');
  if(codes.includes('PORTAL_LOGIN_EXPIRED'))return suggest('login','업무포털 자동 로그아웃. 로그인 허용 범위에서 portal --input=-에 {"op":"restoreLogin"}을 한 번 보내고 실패한 조회만 재개한다. 기존 창은 닫지 않는다.');
  if(codes.includes('NEIS_SESSION_EXPIRED'))return suggest('status','나이스 만료 안내가 확인됐다. 기존 작업의 저장 여부를 대조하고 입력은 반복하지 않는다.');
  if(codes.includes('NEIS_EXTENSION_REQUIRED'))return suggest('inspect','나이스 접속 연장 안내가 열려 있다. 사용자의 선택을 기다린다.');
  if(codes.includes('TAB_NOT_READY'))return suggest('status','portal --input=-에 {"op":"neisAccess"}를 보내 나이스 만료와 로딩을 구분한다. 같은 연결을 반복하지 않는다.');
  if(codes.includes('HOST_UPDATE_REQUIRED'))return suggest('status','현재 실행기는 이전 버전이다. 열린 작업을 보존하고 다음 전용 창 시작 때 적용한다.');
  if(command==='edufine'&&Array.isArray(r.results))return suggest('inspect','성공한 탭의 결과를 보존하고 실패·미확인 탭만 현재 위치를 대조한다.');
  if(codes.includes('PORTAL_LINK_OBSCURED'))return suggest('inspect','포털에서 K-에듀파인 메뉴를 가린 안내를 확인한다.');
  if(['batch','multi'].includes(command)){
    const active=(r.results??[r.neis]).find(x=>x?.id&&x.needsInspection);
    if(active)return suggest('inspect','열린 나이스 탭에서 act --input=-의 inspect로 메뉴·조건·표를 확인한다. 직접 조작 중인 다른 탭은 그대로 둔다.');
    if(codes.includes('MANUAL_CONTROL')&&codes.some(c=>c&&c!=='MANUAL_CONTROL'))
      return suggest('lookup','직접 조작 탭은 건드리지 않고 나머지 실패 항목만 개별 조회한다.');
  }
  if(r.state==='paused'||codes.includes('MANUAL_CONTROL'))return suggest('handoff','직접 조작 탭만 양보한다. 재위임 후 해당 서비스의 제어 상태를 확인한다.');
  if(r.code==='ACTION_PERMISSION_REQUIRED'||r.code==='ACTION_PERMISSION_SCOPE_REQUIRED')
    return suggest('permission','실행 전입니다. 대상 탭·버튼·행과 요청 범위를 대조하고 specs/actions.md의 일회 또는 계속 허용 절차를 사용하세요. 허용한 범위는 다시 묻지 않습니다.');
  if(r.code==='SESSION_BUSY')return suggest('wait','같은 탭에서 다른 작업이 진행 중이다. 인계를 요청하지 않고 해당 작업 종료 후 상태를 확인한다.');
  if(r.code==='ACTION_REFRESH_UNVERIFIED')return suggest('inspect','조회 전송 후 갱신 미확인. 재클릭 전에 같은 탭에서 조건·표와 결과 건수를 대조한다. 머리글만으로 0건을 단정하지 않는다.');
  if(r.code==='HOST_PERMISSION_REQUIRED')return suggest('host','전송 전이면 호스트에서 같은 명령을 한 번만 실행한다.');
  if(r.code==='NO_SHARED_SESSION'){
    if(command==='connect'||args.includes('--connect'))return suggest('status','로그인을 반복하지 말고 status로 연결 상태를 확인한다.');
    return suggest('connect',command==='lookup'&&args.length===1?'lookup 업무명 --connect 한 번으로 연결과 조회를 이어간다.':'connect 한 번 후 조회를 이어간다. 변경은 기존 건부터 확인한다.');
  }
  if(['SESSION_STARTING','SETUP_IN_PROGRESS','AUTH_NOT_CONFIRMED','SETUP_LOGIN_UNCONFIRMED'].includes(r.code))
    return suggest('status','설치·인증을 반복하지 말고 status로 기존 연결을 확인한다.');
  if(['batch','multi'].includes(command)&&!r.code&&codes.some(Boolean))
    return suggest('lookup','성공 항목을 보존하고 code가 있는 항목만 개별 조회한다.');
  if(['act','tab','portal','edufine','main-act'].includes(command)&&!r.hint)
    return suggest('verify','변경을 재전송하지 말고 현재 상태와 대상 목록을 먼저 확인한다.');
  if(r.needsInspection&&['lookup','prepare'].includes(command))
    return suggest('inspect',args[0]?.startsWith('--')?'현재 메뉴와 검색 범위·목록을 대조한다.':'같은 탭에서 메뉴를 대조하고 act --input=-의 inspect로 조건·본문·표를 확인한다. 경로가 불명확하면 map 업무명.');
  return r;
}
if(require.main===module){
const command=process.argv[2];
const work=['lookup','batch','multi','prepare','act','main-act','portal','edufine','tab','draft-check'].includes(command);
let notices;
if(work||['connect','show-main','show-portal'].includes(command)){
  try{notices=require('./update-notice.cjs');notices.start();}catch{}
}
cli(process.argv.slice(2)).catch(e=>({
  ok:false,code:e.safeCode||(/^[A-Z_]+$/.test(e.code||'')?e.code:'SESSION_UNAVAILABLE')
})).then(result=>{
  if(process.argv[2]==='lookup'){
    try{require('./learning.cjs').recordLookup(process.argv[3],result,performance.now());}
    catch{} // Local counters must never change the outcome of a school task.
  }
  if(!result.ok&&!result.hint){
    const hint={
      ACTION_SCOPE_INVALID:'inspect details:true → within:{role:"tabpanel",name:"선택됨, 메뉴명"}, contains:[항목명]',
      ACTION_INVALID:'inspect contains: 1~8개. 선택 목록은 {op:"options",name:"현재 전체 항목명"}',
      ACTION_TARGET_INVALID:'role과 전체 name 확인. radio는 modify:true와 check value:true, 콤보박스는 options 후 select',
      SETUP_REQUIRED:'setup-neis.ps1 -Check로 누락 항목 확인. 최초 단일 조회는 lookup 업무명 --connect',
      CERT_SELECTION_REQUIRED:'등록한 서명 인증서의 표시명과 만료일이 일치하는 한 건이 필요합니다. 암호를 입력하지 않았습니다.'
    }[result.code];
    if(hint)result.hint=hint;
  }
  result=guide(result,command,process.argv.slice(3));
  if(work&&result.ok&&!result.needsInspection&&!result.code&&!Array.isArray(result)){
    const version=notices?.take();
    if(version)result.updateAvailable=version;
  }
  console.log(JSON.stringify(result));
  if(result.ok===false)process.exitCode=1;
});
}
module.exports={waitForLastPage,guide,cli,waitForSession,taskInput,lookup,lookupSession,hasLocalPermission};
