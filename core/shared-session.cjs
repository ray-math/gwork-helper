'use strict';
const net=require('node:net'),fs=require('node:fs'),crypto=require('node:crypto');
const {observeNavigation,lookupRoute,rememberRoute}=require('../scripts/navigation-history.cjs');
const {access,waitForTask}=require('./neis-access.cjs');
const fail=safeCode=>{throw Object.assign(new Error(safeCode),{safeCode});};
const errorResult=e=>({ok:false,code:e.safeCode||'SESSION_UNAVAILABLE'});
// Removing only the cache entry leaves every previous adapter and its
// dependencies reachable through this long-running host's children array.
function unloadAdapter(file){
  const index=module.children.indexOf(require.cache[file]);
  if(index!==-1)module.children.splice(index,1);
  delete require.cache[file];
}

// One request per connection. Publish the random pipe and its key only in the
// current Windows user's protected runs directory, after binding succeeds.
function receive(socket,max,handle){
  let data='';
  socket.setEncoding('utf8');
  socket.setTimeout(190000,()=>socket.destroy());
  socket.on('data',function collect(chunk){
    data+=chunk;
    if(Buffer.byteLength(data)>max)return socket.destroy();
    if(!data.includes('\n'))return;
    socket.off('data',collect);
    try{handle(JSON.parse(data));}catch{socket.destroy();}
  });
}
async function listen(file,dispatch){
  const pipe='\\\\.\\pipe\\gwork-'+crypto.randomUUID();
  const key=crypto.randomBytes(32).toString('hex');
  const sockets=new Set();
  const server=net.createServer(socket=>{
    sockets.add(socket);
    socket.on('close',()=>sockets.delete(socket));
    socket.on('error',()=>socket.destroy());
    receive(socket,40000,({auth,command,input})=>{
      if(auth!==key)return socket.destroy();
      Promise.resolve().then(()=>dispatch(command,input,()=>socket.destroyed))
        .catch(errorResult).then(result=>socket.end(JSON.stringify(result)+'\n'));
    });
  });
  await new Promise((resolve,reject)=>server.once('error',reject).listen(pipe,resolve));
  try{fs.writeFileSync(file,JSON.stringify({pipe,key}),{flag:'wx'});}
  catch(e){server.close();throw e;}
  return ()=>{
    server.close();
    for(const socket of sockets)socket.destroy();
    fs.unlinkSync(file);
  };
}
function send(file,command,input){
  const {pipe,key}=JSON.parse(fs.readFileSync(file,'utf8'));
  if(!/^\\\\\.\\pipe\\gwork-[\da-f-]{36}$/.test(pipe)||!/^[\da-f]{64}$/.test(key))fail('SESSION_ADDRESS_INVALID');
  return new Promise((resolve,reject)=>{
    const socket=net.createConnection(pipe,()=>socket.write(JSON.stringify({auth:key,command,input})+'\n'));
    const lost=()=>reject(Object.assign(new Error(),{safeCode:'SESSION_CONNECTION_LOST'}));
    socket.on('error',lost).on('close',lost);
    receive(socket,2000000,result=>{resolve(result);socket.end();});
  });
}
function controller(session,control,config){
  let main,connecting;
  function bindMain(page,guard){
    if(page.isClosed())fail('SESSION_NOT_READY');
    control=guard;
    main=pageController(session,guard,config);
    page.once('close',()=>{
      if(session.main===page){session.main=null;main=null;}
    });
  }
  if(session.main)bindMain(session.main,control);
  async function ensureMain(){
    const page=await session.openNeis();
    const guard=await require('./takeover.cjs').installTakeover(page);
    await require('../scripts/track-navigation.cjs').track(page,config.root,config.runId).initialize();
    bindMain(page,guard);
  }
  const lanes=new Map(), idle=new Map(), opening=new Set(), services=new Set(),readers=new Set();
  let created=0,reused=0,retired=0,closed=0,reclaimed=0;
  const expired=new Set();
  const readyPanels=new WeakMap();
  let panelHits=0;
  async function samePanel(page,topic){
    const last=readyPanels.get(page);
    if(!last||last.topic!==topic||Date.now()-last.at>300000||
      new Date(last.at+32400000).getUTCDate()!==new Date(Date.now()+32400000).getUTCDate())return false;
    const panel=page.getByRole('tabpanel',{name:'선택됨, '+topic,exact:true}).filter({visible:true});
    return await panel.count()===1&&await page.getByRole('button',{name:'로그아웃',exact:true}).first().isVisible();
  }
  const taskUrl='https://gwe.neis.go.kr/jsp/main.jsp';
  const available=p=>!p.isClosed()&&p.url().split('#')[0]===taskUrl;
  // Keep completed pages out of rotation until their report or loading mask clears.
  const temporary=state=>state==='loading'||state==='dialog';
  const pending=new Map();
  let restoring;
  async function refreshAccess(disconnected){
    if(!session.openNeis)fail('NEIS_SESSION_EXPIRED');
    if(services.size||readers.size||lanes.size||connecting)fail('SESSION_BUSY');
    services.add('login');
    try{
      const check=async()=>{
        if(disconnected())fail('SESSION_CONNECTION_LOST');
        if(await control.state()!=='idle')fail('MANUAL_CONTROL');
      };
      await check();
      let portal=session.portal;
      if(!portal)fail('PORTAL_HOME_CLOSED');
      if(portal.isClosed()){
        const homes=session.context.pages().filter(p=>!p.isClosed()&&p.url().split('#')[0]==='https://gwe.eduptl.kr/bpm_man_mn00_001.do');
        if(homes.length>1)fail('PORTAL_PAGE_REQUIRED');
        if(homes.length)session.portal=homes[0];
        else{
          if(!session.reopenPortal)fail('PORTAL_HOME_CLOSED');
          await session.reopenPortal(disconnected);
        }
        await check();
        portal=session.portal;
        if(!portal||portal.isClosed())fail('PORTAL_HOME_CLOSED');
      }
      const guard=await require('./takeover.cjs').installTakeover(portal);
      if(await guard.state()!=='idle')fail('PORTAL_WORK_ACTIVE');
      try{await require('../services/portal/session.cjs').checkPortalLogin(portal);}
      catch(e){
        if(e.safeCode!=='PORTAL_LOGIN_EXPIRED')throw e;
        const result=await require('../scripts/portal-actions.cjs').run(session,'portal',{op:'restoreLogin'},
          {exclusiveRestore:true,disconnected});
        if(!result?.restored)fail(result?.code||'PORTAL_LOGIN_EXPIRED');
      }
      await check();
      await ensureMain();
      if(await access(session.main)!=='ready')fail('SESSION_NOT_READY');
    }finally{services.delete('login');}
  }
  function defer(page,guard,delay=300){
    if(!available(page)||pending.has(page))return;
    const timer=setTimeout(async()=>{
      pending.delete(page);
      if(!available(page))return;
      const state=await guard.canRetire();
      if(state==='dialog'&&await access(page).catch(()=>'closed')==='expired')return;
      if(temporary(state))defer(page,guard,Math.min(delay*3,5000));
      else if(state==='idle')await release({page,guard},true);
    },delay);
    pending.set(page,timer.unref());
  }
  // Keep one warm AI tab. Reserve the oldest before yielding to any
  // concurrent start. Check ownership on that page again before closing.
  async function release({page,guard},older=false){
    if(!available(page))return;
    if(!older){
      const state=await guard.canRetire();
      if(temporary(state))return defer(page,guard);
      if(state!=='idle'||!available(page))return;
    }
    idle.set(page,guard);
    if(idle.size<2)return;
    const [old,owner]=older?[page,guard]:idle.entries().next().value;
    idle.delete(old);
    const state=await owner.canRetire?.();
    if(temporary(state))defer(old,owner);
    if(state==='idle'&&available(old)&&session.context.pages().some(p=>p!==old&&!p.isClosed())){
      await old.close().catch(()=>{});
      if(old.isClosed())retired++;
      else defer(old,owner);
    }
  }
  // An abandoned read may return to the pool. Never resume its old steps on a new page.
  function arm(id,lane,delay=config.readIdleMs??300000){
    if(lanes.get(id)!==lane||!lane.managed||lane.running)return;
    clearTimeout(lane.timer);
    const timer=lane.timer=setTimeout(async()=>{
      if(!available(lane.page))return;
      const state=await lane.guard.expireRead();
      if(lanes.get(id)!==lane||lane.timer!==timer)return;
      if(state!=='idle'){
        if(temporary(state))arm(id,lane,Math.min(delay,5000));
        else arm(id,lane);
        return;
      }
      lanes.delete(id);
      expired.add(id);
      reclaimed++;
      if(!lane.edited&&!lane.filter)await release(lane,true);
    },delay);
    timer.unref();
  }
  const eduPages=()=>session.context.pages().filter(p=>!p.isClosed?.()&&p.url().startsWith('https://klef.gwe.go.kr/'));
  return async function dispatch(command,input,disconnected=()=>false){
    if(command==='edufine'&&input?.pages!==undefined){
      const {pages,...base}=require('../scripts/portal-actions.cjs').validate(input);
      if(!eduPages().length)fail('EDUFINE_NOT_OPEN');
      const results=await Promise.all(pages.map(async page=>{
        try{return {page,...await dispatch(command,{...base,page},disconnected)};}
        catch(e){return {page,...errorResult(e)};}
      }));
      return {ok:results.every(r=>r.ok),needsInspection:results.some(r=>!r.ok||r.needsInspection),results};
    }
    const exclusiveRestore=command==='portal'&&input?.op==='restoreLogin';
    if(services.has('login')&&command!=='status')fail('SESSION_BUSY');
    if(exclusiveRestore&&(opening.size||connecting||[...lanes.values()].some(l=>l.running||l.edited||l.filter)))fail('SESSION_BUSY');
    if(command==='portal'||command==='edufine'){
      const start=performance.now();
      // Pin independent reads by page identity before the first await. Navigation,
      // SSO and native windows still require exclusive service access.
      const edu=command==='edufine';
      const pages=edu?eduPages():[];
      const read=edu&&pages.length>0&&!input.hold&&Number.isSafeInteger(input.page)&&
        ['inspect','rows','menus','budget','bulk','brief','delta'].includes(input.op);
      const pinned=read?pages[input.page]:null;
      if(read&&!pinned)fail('PORTAL_PAGE_REQUIRED');
      const locks=exclusiveRestore?['login','portal','edufine']:edu&&!pages.length?['portal','edufine']:[command];
      if(locks.some(k=>services.has(k))||((edu||exclusiveRestore)&&(read?readers.has(pinned):readers.size)))fail('SESSION_BUSY');
      if(read)readers.add(pinned);
      else locks.forEach(k=>services.add(k));
      try{
        if(exclusiveRestore&&session.main&&await control.state()!=='idle')fail('PORTAL_WORK_ACTIVE');
        const file=require.resolve('../scripts/portal-actions.cjs');
        unloadAdapter(file);
        const result=await require(file).run(session,command,input,{outputDir:config.outputDir,disconnected,pinned,exclusiveRestore});
        return {...result,elapsedMs:Math.round(performance.now()-start)};
      }finally{
        if(read)readers.delete(pinned);
        else locks.forEach(k=>services.delete(k));
      }
    }
    if(command==='status')return {...(main?await main(command,input,disconnected):
      {ok:true,connected:true,state:session.portal&&!session.portal.isClosed()
        ?await (await require('./takeover.cjs').installTakeover(session.portal)).state():'idle',
        portalOnly:!!session.portal&&!session.portal.isClosed(),mainClosed:true}),
      tabs:{open:created-closed,assigned:lanes.size,opening:opening.size,idle:idle.size,pending:pending.size,created,reused,retired,reclaimed,panelHits}};
    if(command==='connect')return {ok:true,connected:true,reused:true};
    const tab=command==='tab'?validateTab(input):null;
    // The launcher can be closed while an isolated task is still open.
    if(!main&&!(tab&&lanes.has(tab.id))){
      if(services.has('portal'))fail('SESSION_BUSY');
      if(!['tab','show-main','act'].includes(command))fail('SESSION_NOT_READY');
      if(tab&&!['open','start'].includes(tab.action)&&!tab.auto)fail('TAB_NOT_OPEN');
      if(disconnected())fail('SESSION_CONNECTION_LOST');
      connecting??=ensureMain().finally(()=>{connecting=null;});
      await connecting;
    }
    if(command!=='tab')return main(command,input,disconnected);
    const {id,action,request,topic,auto,verified}=tab;
    const managed=action==='start'||auto;
    const existing=lanes.get(id);
    if(existing){
      if(action==='open')return {ok:true,id,reused:true};
      if(managed&&(!existing.topic||(topic&&existing.topic!==topic)))fail('TASK_ACTIVE');
      const result=await existing.run(action,action==='finish'?verified:request,disconnected);
      if(action==='finish'&&lanes.get(id)===existing){
        clearTimeout(existing.timer);
        lanes.delete(id);
        if(existing.conditions&&verified&&!existing.edited&&!existing.filtered&&result.state==='idle'&&result.saved)
          readyPanels.set(existing.page,{topic:existing.topic,at:existing.loaded});
        if(result.state==='idle'&&((!existing.edited&&!existing.filter)||verified))await release(existing);
      }
      return {...result,id,...(action==='start'?{reused:true}:{})};
    }
    if(opening.has(id))fail('SESSION_BUSY');
    if(auto&&expired.has(id))fail('TASK_EXPIRED');
    if(action!=='open'&&!managed)fail('TAB_NOT_OPEN');
    if(lanes.size+opening.size>=3)fail('TAB_LIMIT');
    opening.add(id);
    let page,recycled=false,warm=false,loaded=Date.now();
    try{
      const anchor=session.main;
      let state=await access(anchor);
      const restore=async()=>{
        if(request?.modify)fail('NEIS_SESSION_EXPIRED');
        if(anchor===session.main)restoring??=refreshAccess(disconnected).finally(()=>{restoring=null;});
        if(restoring)await restoring;
        if(disconnected())fail('SESSION_CONNECTION_LOST');
      };
      if(state==='expired')await restore();
      else if(restoring)await restoring;
      if(state==='expiryPrompt'&&anchor===session.main){
        const extension=require('./neis-extension.cjs');
        if(request?.modify||!extension.enabled()||lanes.size||services.size||readers.size||opening.size!==1)
          fail('NEIS_EXTENSION_REQUIRED');
        const guard=control;
        await guard.begin();
        try{
          await extension.extendSession(anchor,async()=>{
            if(disconnected()||anchor!==session.main)fail('VIEW_CHANGED');
            await guard.beforeStep();
          });
        }finally{await guard.end();}
        state=await access(anchor);
        if(state==='expired')fail('NEIS_SESSION_EXPIRED');
        if(state==='expiryPrompt')fail('NEIS_EXTENSION_REQUIRED');
      }
      const u=new URL(session.main.url());
      if(u.origin!=='https://gwe.neis.go.kr'||u.pathname!=='/jsp/main.jsp'||disconnected())fail('SESSION_NOT_READY');
      const navigation={waitUntil:'domcontentloaded',timeout:12000};
      // Reserve before awaiting so simultaneous chats cannot claim the same page.
      for(const [candidate,guard] of idle){
        idle.delete(candidate);
        if(!available(candidate))continue;
        const canRead=input.conditions&&await samePanel(candidate,topic).catch(()=>false);
        const state=canRead?await guard.canRetire():await guard.prepareReuse();
        if(temporary(state))defer(candidate,guard);
        if(state!=='idle')continue;
        if(disconnected()){await release({page:candidate,guard});fail('SESSION_CONNECTION_LOST');}
        page=candidate;
        recycled=true;
        if(canRead){
          loaded=readyPanels.get(page).at;
          warm=true;
          panelHits++;
        }else await page.reload(navigation);
        readyPanels.delete(page);
        reused++;
        break;
      }
      if(disconnected())fail('SESSION_CONNECTION_LOST');
      if(!page){
        page=await (session.taskPage?session.taskPage():session.context.newPage());
        created++;
        page.once('close',()=>{
          closed++;
          clearTimeout(pending.get(page));
          pending.delete(page);
          idle.delete(page);
          for(const [key,lane] of lanes)if(lane.page===page){clearTimeout(lane.timer);lanes.delete(key);}
        });
        await page.goto(u.origin+u.pathname,navigation);
      }
      if(new URL(page.url()).origin!==u.origin||new URL(page.url()).pathname!==u.pathname)fail('TAB_LOGIN_REQUIRED');
      try{await waitForTask(page);}
      catch(e){
        if(e.safeCode==='TAB_DIALOG_BLOCKED'&&!request?.modify&&
           await require('./read-notice.cjs').candidate(page)){
          const gate=await require('./takeover.cjs').installTakeover(page);
          await gate.begin();
          try{
            await require('./read-notice.cjs').clearReadNotice(page,async()=>{
              if(disconnected())fail('SESSION_CONNECTION_LOST');
              await gate.beforeStep();
            });
          }finally{await gate.end();}
          await waitForTask(page);
        }else{
          // Only an unassigned, newly opened page can retry navigation. No work has run yet.
          if(e.safeCode!=='NEIS_SESSION_EXPIRED'||state==='expired'||recycled)throw e;
          await restore();
          if(!available(page)||await access(page)!=='expired')fail('VIEW_CHANGED');
          await page.goto(taskUrl,navigation);
          await waitForTask(page);
        }
      }
      if(disconnected())fail('SESSION_CONNECTION_LOST');
      const guard=await require('./takeover.cjs').installTakeover(page);
      const lane={page,guard,managed,running:0,topic:topic||'_default',edited:false,conditions:input.conditions,loaded};
      const run=pageController({...session,main:page,showMain:()=>session.showPage(page)},guard,{...config,topic:lane.topic,warm});
      lane.run=async(...args)=>{
        clearTimeout(lane.timer);
        lane.timer=null;
        lane.running++;
        try{
          const [op,req]=args;
          const result=await run(...args);
          if(op==='act'&&!lane.edited)trackEdits(lane,req,result);
          return result;
        }catch(e){
          if(args[0]==='act'&&args[1].modify)lane.edited=true;
          throw e;
        }
        finally{lane.running--;arm(id,lane);}
      };
      expired.delete(id);
      lanes.set(id,lane);
      if(managed)return lane.run(action,request,disconnected).then(result=>({...result,id,reused:false,...(recycled?{recycled:true}:{})}));
      await guard.startTask();
      return {ok:true,id,reused:false,...(recycled?{recycled:true}:{})};
    }catch(e){
      if(page&&!page.isClosed()){
        if(!recycled)await page.close().catch(()=>{});
        else defer(page,await require('./takeover.cjs').installTakeover(page));
      }
      fail(e.safeCode||(e.name==='TimeoutError'?'TAB_NAVIGATION_TIMEOUT':'TAB_NOT_READY'));
    }finally{opening.delete(id);}
  };
}
// A scoped selection alone is not proof of a filter. Require a successful
// query in that same selected panel. A write or failed edit stays protected.
function trackEdits(lane,request,result){
  if(!result.ok&&request.modify){lane.edited=true;return;}
  for(const step of request.steps){
    const panel=!step.row&&step.within?.role==='tabpanel'&&step.within.name.startsWith('선택됨, ')&&step.within.name;
    if(step.op==='select'&&panel&&(!lane.filter||lane.filter===panel)){
      lane.filter=panel;
      lane.filtered=true;
    }else if(result.ok&&step.op==='click'&&panel&&panel===lane.filter&&
        (!step.role||step.role==='button')&&/^(조회|검색)$/.test(step.name)){
      lane.filter=null;
    }else if(request.modify&&!['inspect','read','options','rows','assert','reportInfo','reportText'].includes(step.op)){
      lane.edited=true;
      return;
    }
  }
}
function validateTab(input){
  if(!input||typeof input.id!=='string'||!/^[a-zA-Z0-9가-힣_-]{1,32}$/.test(input.id)||
    !['open','status','pause','resume','act','start','finish'].includes(input.action)||
    Object.keys(input).some(k=>!['id','action','request','topic','auto','verified','conditions'].includes(k))||
    (input.conditions!==undefined&&(input.action!=='start'||input.conditions!==true))||
    (input.action==='start'?typeof input.topic!=='string'||!input.topic.trim()||input.topic.length>64||input.topic.trim()!==input.topic||/[\x00-\x1f]/.test(input.topic):input.topic!==undefined)||
    (input.auto!==undefined&&(input.action!=='act'||input.auto!==true))||
    (input.verified!==undefined&&(input.action!=='finish'||typeof input.verified!=='boolean')))fail('TAB_INPUT_INVALID');
  if(input.action==='act')return {...input,request:require('../services/neis/screen-actions.cjs').validateActions(input.request)};
  if(input.request!==undefined)fail('TAB_INPUT_INVALID');
  return input;
}
let moduleVersion;
function pageController(session,control,{root,runId,outputDir,topic,warm}){
  const page=session.main;
  const route=[],fields=[];
  let busy=false, navigationPending=false, finished=false;
  // Focus the NEIS page that owns the decision. The watcher never accepts it.
  let watching=false;
  async function watchForDecision(){
    if(watching||!control.attention)return;
    watching=true;
    try{
      const dialog=page.getByRole('dialog').or(page.getByRole('alertdialog'))
        .filter({has:page.getByRole('button',{name:/^(확인|예|아니오|동의|계속)$/})}).first();
      await dialog.waitFor({state:'visible',timeout:6500});
      if(finished||busy||await control.state()!=='idle'||!await dialog.isVisible())return;
      // The next guarded read handles a sole informational notice. The
      // background watcher itself never clicks or resumes a paused tab.
      if(topic&&await require('./read-notice.cjs').candidate(page))return;
      const url=new URL(page.url());
      if(url.origin!=='https://gwe.neis.go.kr'||!['/jsp/main.jsp','/'].includes(url.pathname))return;
      if(!finished&&await control.attention()==='paused')await session.showMain();
    }catch(error){
      if(error.name!=='TimeoutError'&&!page.isClosed())console.warn('NEIS_ATTENTION_UNAVAILABLE');
    }finally{watching=false;}
  }
  async function ready(){
    const url=new URL(page.url());
    if(url.origin!=='https://gwe.neis.go.kr'||!['/jsp/main.jsp','/'].includes(url.pathname))fail('SESSION_EXPIRED');
    const signOut=page.getByRole('button',{name:'로그아웃',exact:true}).first();
    if(!await signOut.isVisible()){
      await signOut.waitFor({state:'visible',timeout:1500}).catch(()=>fail('SESSION_NOT_READY'));
      if(page.url()!==url.href)fail('SESSION_NOT_READY');
    }
  }
  return async (command,input,disconnected=()=>false)=>{
    if(command==='show-main'){await session.showMain();return {ok:true,reused:true};}
    if(command==='pause'){await control.pause();return {ok:true,state:'paused'};}
    const started=performance.now();
    if(command==='status'){
      const neis=await access(page);
      if(neis==='expired'||neis==='expiryPrompt')
        return {ok:true,connected:true,state:await control.state(),neis,ready:false};
      await ready();
      const state=await control.state();
      return {ok:true,connected:true,state,neis:neis==='loading'?'ready':neis,ready:neis!=='dialog'&&state==='idle',...(state==='paused'&&control.reason?{reason:await control.reason()}:{})};
    }
    if(busy)fail('SESSION_BUSY');
    busy=true;
    try{
      if(command!=='finish'){
        if(await access(page)==='expired')fail('NEIS_SESSION_EXPIRED');
        await ready();
      }
      if(command==='resume'){await control.resume();return {ok:true,state:await control.state()};}
      if(topic&&command==='finish'){
        const state=await control.finishTask();
        finished=true;
        const saved=state==='idle'&&input===true&&topic!=='_default'&&rememberRoute({root,topic,steps:route}).length>0;
        if(saved&&fields.length)require('../scripts/form-memory.cjs').saveForm({root,topic,steps:fields});
        return {ok:true,state,saved};
      }
      if(topic&&(command==='act'||command==='start')){
        if(disconnected())fail('SESSION_CONNECTION_LOST');
        const status=await control.startTask();
        if(status!=='idle')fail(status==='busy'?'SESSION_BUSY':'MANUAL_CONTROL');
        if(command==='start'){
          const steps=lookupRoute({root,topic});
          if(warm&&!route.length)route.push(...steps);
          return {ok:true,route:steps,fields:require('../scripts/form-memory.cjs').loadForm({root,topic}),...(warm?{warm:true}:{})};
        }
      }
      if(command!=='act')fail('UNKNOWN_COMMAND');
      await control.begin();
      try{
        let first=true;
        const beforeStep=async()=>{
          if(disconnected())fail('SESSION_CONNECTION_LOST');
          if(first){first=false;await control.beforeStep();}
          else await Promise.all([ready(),control.beforeStep()]);
        };
        // Pick up common control fixes without a second certificate login.
        const modulePath=require.resolve('../services/neis/screen-actions.cjs');
        const version=fs.statSync(modulePath).mtimeMs;
        if(version!==moduleVersion){unloadAdapter(modulePath);moduleVersion=version;}
        const result=await require(modulePath).runActions(page,input,{outputDir,beforeStep,taskManaged:true});
        const menus=input.steps.filter(s=>s.op==='click'&&!s.row&&!s.within);
        if((navigationPending||menus.some(s=>s.role!=='button'||/메뉴/.test(s.name))||input.steps.some(s=>s.op==='inspect'&&!s.contains&&!s.within))&&await control.state()==='busy'){
          const update=await observeNavigation(page,{root,runId,initial:true});
          navigationPending=!!update.error;
          if(update.changes?.length)result.menuChanges=update.changes;
        }
        // A pause followed by an immediate hand-back leaves this older request
        // idle, not busy. Do not report its potentially stale reads as current.
        if(await control.state()!=='busy')return {...result,ok:false,code:'MANUAL_CONTROL'};
        if(result.ok&&topic&&topic!=='_default'){
          fields.push(...require('../scripts/form-memory.cjs').hints(input.steps,result.results));
          fields.splice(0,Math.max(0,fields.length-24));
          route.push(...menus);
          route.splice(0,Math.max(0,route.length-24));
        }
        return {...result,elapsedMs:Math.round(performance.now()-started)};
      }finally{await control.end();
        if(input.steps.some(s=>require('../services/neis/screen-actions.cjs').watchDecision(s.op))&&!disconnected())setImmediate(()=>void watchForDecision());}
    }finally{busy=false;}
  };
}
module.exports={controller,listen,send,validateTab};
