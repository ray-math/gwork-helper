'use strict';
// The optional dedicated Edge profile remembers site choices, never a personal profile.
const path=require('node:path'),fs=require('node:fs');
const {createRequire}=require('node:module');
const root=path.resolve(__dirname,'..'),repo=createRequire(path.join(root,'package.json'));
const {chromium}=repo('playwright');
const PORTAL='https://gwe.eduptl.kr',NEIS='https://gwe.neis.go.kr';
const fail=code=>{throw Object.assign(new Error(code),{safeCode:code});};
const visible=l=>l.filter({visible:true});
async function one(l,code){if(await l.count()!==1)fail(code);return l;}
// Older installs registered only the thumbprint. Resolve the public certificate
// locally when a decorated label is needed. Never guess a numeric suffix.
async function registeredLabel(id){
  const script=`[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
    . ./setup-cert.ps1
    foreach($cert in Get-GworkCertificates){
      if($cert.Id -eq $env:GWORK_CERT_ID){[Console]::Write($cert.DisplayName);break}
    }`;
  return new Promise(resolve=>require('node:child_process').execFile('powershell.exe',
    ['-NoLogo','-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-Command',script],
    {cwd:__dirname,env:{...process.env,GWORK_CERT_ID:id},windowsHide:true,timeout:7000},
    (error,out)=>resolve(error?'':out.trim())));
}
async function certificateRow(portal,owner,cert,resolveLabel=registeredLabel){
  const rows=visible(portal.locator('#kc_cert_list tbody tr'));
  if(!/^[가-힣]{2,8}$/.test(owner))fail('CERT_SELECTION_REQUIRED');
  if(cert&&(!/^[A-F0-9]{40}$/i.test(cert.id)||!/^\d{4}-\d{2}-\d{2}$/.test(cert.expires)))
    fail('CERT_SELECTION_REQUIRED');
  const matchName=pattern=>rows.filter({has:portal.locator('td:visible').filter({hasText:pattern})});
  let row=matchName(new RegExp('^\\s*'+owner+'\\s*$'));
  if(cert){
    const display=cert.displayName??(await row.count()?'':await resolveLabel(cert.id));
    if(display&&display!==owner){
      if(typeof display!=='string'||!new RegExp('^(?:[0-9]+[ _-]?)?'+owner+'(?:[ _-]?[0-9]+| *\\([0-9]+\\))?$').test(display))
        fail('CERT_SELECTION_REQUIRED');
      const escaped=display.replace(/[()]/g,'\\$&');
      row=matchName(new RegExp('^\\s*(?:'+owner+'|'+escaped+')\\s*$'));
    }
    const [year,month,day]=cert.expires.split('-');
    const expiry=new RegExp('^\\s*'+year+'[./-]0?'+Number(month)+'[./-]0?'+Number(day)+'(?:\\s+\\d{2}:\\d{2}(?::\\d{2})?)?\\s*$');
    row=row.filter({has:portal.locator('td:visible').filter({hasText:expiry})});
  }
  try{await row.first().waitFor({state:'visible',timeout:7000});}
  catch(error){
    if(error.name!=='TimeoutError')throw error;
    fail(await rows.count()?'CERT_SELECTION_REQUIRED':'CERT_LIST_EMPTY');
  }
  if(cert){
    // Prefer an exposed fingerprint. If the portal omits it, the exact name
    // and expiry must still identify one unique row.
    const ids=await row.evaluateAll(nodes=>nodes.map(n=>n.getAttribute('data-thumbprint')??n.getAttribute('data-fingerprint')));
    if(ids.some(id=>id!==null)){
      const hits=ids.filter(id=>id?.replace(/[:\s]/g,'').toUpperCase()===cert.id.toUpperCase());
      if(hits.length!==1)fail('CERT_SELECTION_REQUIRED');
      const attr=JSON.stringify(hits[0]);
      row=row.and(portal.locator('tr[data-thumbprint='+attr+'],tr[data-fingerprint='+attr+']'));
    }
  }
  return one(row,'CERT_SELECTION_REQUIRED');
}
function startupErrorCode(error,phase){
  if(phase==='authentication'&&(error.name==='TimeoutError'||error.safeCode==='HEADLESS_STARTUP_TIMEOUT'))return 'AUTH_NOT_CONFIRMED';
  if(phase==='launch'&&(error.code==='ENOMEM'||/\b(?:ENOMEM|out of memory|STATUS_NO_MEMORY|ERROR_COMMITMENT_LIMIT)\b/i.test(error.message)))return 'EDGE_MEMORY_UNAVAILABLE';
  return error.safeCode||(/^[A-Z_]+$/.test(error.code||'')?error.code:'HEADLESS_SESSION_FAILED');
}
const isNeisMain = url => url.origin === NEIS && ['/', '/jsp/main.jsp'].includes(url.pathname);

async function grantKlefLoopback(cdp,browserContextId,consent,dedicated=false) {
  const origin='https://klef.gwe.go.kr';
  if(!Array.isArray(consent?.browserPermissions)||!consent.browserPermissions.some(p=>
    p?.origin===origin && p.permission==='loopback-network' && p.reuseConsent===true &&
    p.scope===(dedicated?'dedicated-edge':'independent-temporary-headless-context')))return false;
  if(!browserContextId&&!dedicated)fail('NEIS_WINDOW_CONTEXT_NOT_UNIQUE');
  try{
    await cdp.send('Browser.setPermission',{browserContextId,origin,
      permission:{name:'loopback-network'},setting:'granted'});
    return true;
  }catch{
    // Older Edge versions can keep the browser prompt. Never broaden this grant.
    console.warn('KLEF_LOOPBACK_PERMISSION_UNAVAILABLE');
    return false;
  }
}

async function createMinimizedPage(browser, context, dedicated=false) {
  const cdp = await browser.newBrowserCDPSession();
  try {
    const { browserContextIds } = await cdp.send('Target.getBrowserContexts');
    if (browserContextIds.length !== (dedicated?0:1)) fail('NEIS_WINDOW_CONTEXT_NOT_UNIQUE');
    const consent=JSON.parse(fs.readFileSync(path.join(root,'private','consent.json'),'utf8').replace(/^\uFEFF/,''));
    // Detaching a permission-owning Edge session resets ALL grants for this
    // context, including the portal certificate client. Browser.close disposes it.
    const ownsGrant=await grantKlefLoopback(cdp,browserContextIds[0],consent,dedicated);
    if(dedicated){
      const pages=context.pages();
      if(pages.length!==1||pages[0].url()!=='about:blank')fail('EDGE_PROFILE_STARTUP_UNEXPECTED');
      return pages[0];
    }
    const [page] = await Promise.all([
      context.waitForEvent('page', { timeout: 5000 }),
      cdp.send('Target.createTarget', {
        url: 'about:blank', browserContextId: browserContextIds[0],
        newWindow: true, windowState: 'minimized', focus: false
      })
    ]);
    if(!ownsGrant)await cdp.detach();
    return page;
  } catch(error) {
    await cdp.detach().catch(()=>{});
    throw error;
  }
}

async function setWindowState(context, page, windowState) {
  const cdp = await context.newCDPSession(page);
  try {
    const { windowId, bounds } = await cdp.send('Browser.getWindowForTarget');
    if (windowState === 'normal' && bounds.windowState !== 'minimized') return;
    if (windowState !== bounds.windowState) {
      await cdp.send('Browser.setWindowBounds', { windowId, bounds: { windowState } });
    }
  } finally {
    await cdp.detach();
  }
}

function profilePath(owner,identity=root){
  const setting=path.join(root,'private','edge-profile.json');
  if(!fs.existsSync(setting))return;
  const opt=JSON.parse(fs.readFileSync(setting,'utf8').replace(/^\uFEFF/,''));
  if(opt.mode!=='dedicated'||opt.sessionPermissions!==true)return;
  const base=process.env.LOCALAPPDATA;
  if(!base||!path.isAbsolute(base)||base.startsWith('\\\\'))fail('EDGE_PROFILE_PATH_INVALID');
  const hash=require('node:crypto').createHash('sha256').update(JSON.stringify([identity,owner])).digest('hex').slice(0,24);
  // The private run directory's ancestors have already passed the Windows ACL check.
  const dir=path.join(base,'gwork-helper','private','edge-'+hash);
  if(!fs.existsSync(dir))fs.mkdirSync(dir);
  if(!fs.lstatSync(dir).isDirectory()||fs.lstatSync(dir).isSymbolicLink())fail('EDGE_PROFILE_PATH_INVALID');
  return {dir,wxsAuto:opt.wxsAuto===true};
}

// Address the new target by a unique blank URL, never by "next tab" alone.
async function backgroundPage(context,source,minimized=false){
  const url='about:blank#'+require('node:crypto').randomUUID();
  const cdp=await context.newCDPSession(source);
  try{
    const {targetInfo}=await cdp.send('Target.getTargetInfo');
    await cdp.send('Target.createTarget',{url,browserContextId:targetInfo.browserContextId,
      ...(minimized?{newWindow:true,windowState:'minimized',focus:false}:{background:true})});
    const end=Date.now()+5000;
    do{
      const page=context.pages().find(p=>p.url()===url);
      if(page)return page;
      await new Promise(r=>setTimeout(r,20));
    }while(Date.now()<end);
    fail('TASK_PAGE_UNAVAILABLE');
  }finally{await cdp.detach().catch(()=>{});}
}

async function enterNeis(context,source){
  const entry=await one(visible(source.locator('a.menuBtn').filter({hasText:/^나이스$/})),'NEIS_ENTRY_LINK_NOT_UNIQUE');
  const popup=source.waitForEvent('popup',{timeout:10000});
  const same=source.waitForURL(isNeisMain,{waitUntil:'commit',timeout:10000}).then(()=>source);
  const opened=Promise.any([popup,same]).catch(()=>null);
  await entry.press('Enter',{timeout:4000});
  const main=await opened;
  if(!main)fail('NEIS_MAIN_NOT_OPENED');
  if(main!==source)await setWindowState(context,main,'minimized');
  await main.waitForURL(isNeisMain,{timeout:15000});
  await visible(main.getByRole('button',{name:'로그아웃',exact:true})).waitFor({state:'visible',timeout:10000});
  return main;
}

async function portalOrigin(page){
  let url=new URL(page.url());
  if(url.origin==='https://idp1-gwe.neis.go.kr:9443'&&
      ['/Login_Server/validation.jsp','/Login_Server/generateFP.jsp'].includes(url.pathname)){
    await page.waitForURL(u=>u.origin===PORTAL,{waitUntil:'domcontentloaded',timeout:8000})
      .catch(()=>fail('UNEXPECTED_LOGIN_ORIGIN'));
    url=new URL(page.url());
  }
  if(url.origin!==PORTAL)fail('UNEXPECTED_LOGIN_ORIGIN');
  return url;
}
async function reopenPortal(session,authenticate,disconnected){
  const {context}=session;
  const anchor=context.pages().find(p=>!p.isClosed());
  if(!anchor)fail('SESSION_CLOSED');
  const page=await backgroundPage(context,anchor);
  const home=PORTAL+'/bpm_man_mn00_001.do';
  const check=async()=>{
    if(disconnected()||!session.portal.isClosed()||page.isClosed())fail('VIEW_CHANGED');
  };
  try{
    await page.goto(home,{waitUntil:'domcontentloaded',timeout:12000});
    await check();
    const url=await portalOrigin(page);
    await check();
    const expired=url.pathname.startsWith('/bpm_lgn_')||
      await page.getByRole('dialog').filter({hasText:/정보보호를 위해 업무포털을 로그아웃하였습니다/}).isVisible();
    if(expired){
      if(authenticate)await authenticate(page,check);
      else{
        // Use the session's existing login routine in a separate temporary page.
        const anchor=Object.create(session);
        anchor.portal=page;
        await anchor.restorePortal(check);
        await check();
        await page.goto(home,{waitUntil:'domcontentloaded',timeout:12000});
      }
    }
    await check();
    if(page.url().split('#')[0]!==home)fail('PORTAL_HOME_UNAVAILABLE');
    await page.locator('a.menuBtn').filter({hasText:/^나이스$/}).first().waitFor({state:'visible',timeout:6000});
    await require('../services/portal/session.cjs').checkPortalLogin(page);
    await check();
    session.portal=page;
  }finally{
    if(session.portal!==page&&!page.isClosed()&&page.url().split('#')[0]===home)await page.close().catch(()=>{});
  }
}

async function openMainDisplaySession({portalOnly=false,temporaryPortal=false}={}){
  if(temporaryPortal&&!portalOnly)fail('PORTAL_INPUT_INVALID');
  let context,profileDir;
  const timings={},started=Date.now();let browser,portal,owner,secret='',phase='launch',authAttempted=false,secretRead=false,observedOrigin,observedPath,localNetworkAccessGranted=false;
  let cancelled=false,launchInProgress=false;
  const mark=label=>{if(cancelled)fail('HEADLESS_STARTUP_TIMEOUT');phase=label;};
  async function bounded(promise,ms,code){let timer;try{return await Promise.race([promise,new Promise((_,reject)=>{timer=setTimeout(()=>{if(code==='HEADLESS_STARTUP_TIMEOUT')cancelled=true;reject(Object.assign(new Error(code),{safeCode:code}));},ms);})]);}finally{clearTimeout(timer);}}
  async function closeBrowser(){
    if(!browser.isConnected())return;
    try{await bounded(profileDir?context.close():browser.close(),12000,'BROWSER_CLOSE_TIMEOUT');}
    catch(error){if(browser.isConnected()&&!/Target page, context or browser has been closed/.test(error.message))throw error;}
    if(!browser.isConnected())return;
    let finish;
    const disconnected=new Promise(resolve=>{finish=resolve;browser.once('disconnected',finish);});
    try{if(browser.isConnected())await bounded(disconnected,2500,'BROWSER_CLOSE_UNCONFIRMED');}
    finally{browser.off('disconnected',finish);}
  }
  try{
    return await bounded((async()=>{
    mark('launch');
    const profile=JSON.parse(fs.readFileSync(root+'/private/profile.json','utf8').replace(/^\uFEFF/,''));
    owner=profile.schemaVersion===2?profile.person?.name:profile.schemaVersion===1?profile.profile?.name:undefined;
    if(typeof owner!=='string'||!owner.trim())fail('LOGIN_PROFILE_NAME_REQUIRED');
    // A fresh diagnostic window must not share the running Edge profile.
    // Keep the installed profile mode and its existing origin-specific consent.
    const dedicated=profilePath(owner,temporaryPortal?
      [root,'portal-verification']:root);
    profileDir=dedicated?.dir;
    if(!temporaryPortal)await autoWxs(dedicated);
    mark('launch');
    const options={channel:'msedge',headless:false,chromiumSandbox:true,timeout:15000,args:['--start-minimized']};
    launchInProgress=true;
    try{
      if(profileDir){
        context=await chromium.launchPersistentContext(profileDir,{...options,viewport:null});
        browser=context.browser();
      }else browser=await chromium.launch(options);
    }
    finally{launchInProgress=false;}
    if(cancelled){await closeBrowser();fail('HEADLESS_STARTUP_TIMEOUT');}
    mark('context');
    if(profileDir)await context.clearCookies();
    else context=await browser.newContext({viewport:null});
    {
      mark('local-network-permission');
      await context.grantPermissions(['local-network-access'],{origin:PORTAL});
      localNetworkAccessGranted=true;
    }
    portal=await createMinimizedPage(browser,context,!!profileDir);
    const downloads=await browser.newBrowserCDPSession();
    const ids=profileDir?[]:(await downloads.send('Target.getBrowserContexts')).browserContextIds;
    await require('../core/native-downloads.cjs').enable(context,downloads,ids[0]);
    if(profileDir)await require('./portal-actions.cjs').quietDownloads({context,portal},true);
    async function authenticate(portal,checkpoint=async()=>{}){
      try{
        mark('portal');
        await portal.goto(PORTAL+'/bpm_lgn_lg00_001.do',{waitUntil:'domcontentloaded',timeout:15000});
        async function verifyOrigin(){
          let portalUrl=new URL(portal.url());
          if(portalUrl.origin==='https://idp1-gwe.neis.go.kr:9443'&&['/Login_Server/validation.jsp','/Login_Server/generateFP.jsp'].includes(portalUrl.pathname)){
            observedOrigin=portalUrl.origin;observedPath=portalUrl.pathname;
            await portal.waitForURL(u=>u.origin===PORTAL,{timeout:8000});
            portalUrl=new URL(portal.url());
          }
          observedOrigin=portalUrl.origin;observedPath=portalUrl.pathname;
          if(portalUrl.origin!==PORTAL)fail('UNEXPECTED_LOGIN_ORIGIN');
        }
        await verifyOrigin();
        const neisLink=()=>portal.locator('a.menuBtn').filter({hasText:/^나이스$/});
        if(await neisLink().count()!==1){
          const {preparePortalLogin,waitForCertificateDialog}=require('./portal-login.cjs');
          mark('portal-ready-wait');
          await preparePortalLogin(portal,{clickLogin:true,verifyOrigin});
          mark('certificate-modal-wait');
          await waitForCertificateDialog(portal,{verifyOrigin});
          const modal=visible(portal.locator('#kc_dialog_default'));
          const disk=visible(portal.locator('#kc_cert_position .kc-cert-hdk button'));
          const rows=visible(portal.locator('#kc_cert_list tbody tr'));
          try{await disk.or(rows).first().waitFor({state:'visible',timeout:3000});}
          catch{fail('CERT_CLIENT_NOT_READY');}
          await verifyOrigin();
          await one(modal,'CERT_MODAL_NOT_UNIQUE');
          const disks=await disk.count();
          if(disks>1)fail('CERT_DISK_NOT_UNIQUE');
          if(disks===1){
            mark('certificate-disk-click');
            try{await disk.click({timeout:3000});}
            catch{fail('CERT_CLIENT_NOT_READY');}
          }
          mark('certificate-row-wait');
          const row=await certificateRow(portal,owner,profile.certificate);
          mark('certificate-row-click');
          await row.click({timeout:3000});
          mark('certificate-password-ready');
          const field=visible(portal.locator('#kc_content_default input[name="certPassword"]'));
          try{await field.first().waitFor({state:'visible',timeout:2000});}
          catch{fail('CERT_PASSWORD_INPUT_BLOCKED');}
          const confirm=visible(portal.locator('#kc_dialog_default .kc-buttons-layout button.kc-btn-blue'));
          try{await field.click({trial:true,timeout:2000});}
          catch{fail('CERT_PASSWORD_INPUT_BLOCKED');}
          await checkpoint();
          await verifyOrigin();
          await one(modal,'CERT_MODAL_NOT_UNIQUE');
          await one(confirm,'CERT_CONFIRM_NOT_UNIQUE');
          await one(field,'CERT_PASSWORD_INPUT_BLOCKED');
          if(await field.getAttribute('type')!=='password'||!await field.isEditable())fail('CERT_PASSWORD_INPUT_BLOCKED');
          if(new URL(portal.url()).origin!==PORTAL)fail('UNEXPECTED_LOGIN_ORIGIN');
          mark('password');
          secret=repo('./scripts/login-secret.cjs').readSecret();
          secretRead=true;
          if(typeof secret!=='string'||!secret.length||secret.length>50)fail('LOGIN_SECRET_INVALID');
          await field.fill('',{timeout:2000});
          await field.pressSequentially(secret,{timeout:7000});
          if(await field.inputValue()!==secret)fail('CERT_PASSWORD_INPUT_BLOCKED');
          await checkpoint();
          if(new URL(portal.url()).origin!==PORTAL)fail('UNEXPECTED_LOGIN_ORIGIN');
          secret='';mark('authentication');authAttempted=true;
          await confirm.click({timeout:4000});
          await neisLink().waitFor({state:'visible',timeout:15000});
        }
      }finally{secret='';}
    }
    // A minimized Edge window can suspend rendering while the login button
    // is visible in the DOM. Playwright needs rendering frames to check that
    // the login and certificate controls are stable before clicking them.
    await setWindowState(context,portal,'normal');
    await authenticate(portal);
    timings.loginMs=Date.now()-started;
    mark(portalOnly?'portal-ready':'neis-link');
    if(portalOnly&&portal.url().split('#')[0]!==PORTAL+'/bpm_man_mn00_001.do'){
      await portal.goto(PORTAL+'/bpm_man_mn00_001.do',{waitUntil:'domcontentloaded',timeout:12000});
      if(portal.url().split('#')[0]!==PORTAL+'/bpm_man_mn00_001.do')fail('PORTAL_HOME_UNAVAILABLE');
    }
    const main=portalOnly?null:await enterNeis(context,portal);
    await setWindowState(context,portal,'minimized');
    timings.entryMs=Date.now()-started;
    return {
      browser,context,main,portal,timings,authAttempted,secretRead,localNetworkAccessGranted,close:closeBrowser,
      reopenPortal(disconnected){return reopenPortal(this,null,disconnected);},
      async restorePortal(checkpoint){
        const temp=await backgroundPage(context,this.portal);
        try{
          await authenticate(temp,checkpoint);
          if(new URL(temp.url()).origin!==PORTAL)fail('UNEXPECTED_LOGIN_ORIGIN');
          await require('../services/portal/session.cjs').checkPortalLogin(temp);
        }finally{
          if(!temp.isClosed()&&(temp.url().startsWith('about:blank#')||new URL(temp.url()).origin===PORTAL))
            await temp.close().catch(()=>{});
        }
      },
      taskPage(){return backgroundPage(context,this.main);},
      async openNeis(){
        // A surviving task page supplies only the browser context, never a navigation target.
        const anchor=[this.portal,...context.pages()].find(p=>p&&!p.isClosed());
        if(!anchor)fail('SESSION_CLOSED');
        const source=await backgroundPage(context,anchor,true);
        try{
          await source.goto(PORTAL+'/bpm_man_mn00_001.do',{waitUntil:'domcontentloaded',timeout:12000});
          if(new URL(source.url()).origin!==PORTAL||new URL(source.url()).pathname.startsWith('/bpm_lgn_'))fail('PORTAL_LOGIN_EXPIRED');
          await require('../services/portal/session.cjs').checkPortalLogin(source);
          await source.locator('a.menuBtn').filter({hasText:/^나이스$/}).first().waitFor({state:'visible',timeout:6000});
          this.main=await enterNeis(context,source);
          return this.main;
        }finally{if(this.main!==source)await source.close().catch(()=>{});}
      },
      async showPage(page){
        await setWindowState(context,page,'normal');
        await page.bringToFront();
      },
      async showMain(){
        await this.showPage(this.main);
      }
    };

    })(),35000,'HEADLESS_STARTUP_TIMEOUT');
  }catch(error){
    secret='';let browserCloseCode;
    if(browser){
      try{await closeBrowser();}
      catch(closeError){browserCloseCode=closeError.safeCode||'BROWSER_CLOSE_FAILED';}
    }else if(launchInProgress)browserCloseCode='BROWSER_CLOSE_UNCONFIRMED';
    throw Object.assign(new Error('HEADLESS_SESSION_STOPPED'),{safeCode:startupErrorCode(error,phase),phase,authAttempted,secretRead,localNetworkAccessGranted,timings,observedOrigin,observedPath,browserCloseCode,totalMs:Date.now()-started});
  }finally{secret='';}
}

module.exports={reopenPortal,openMainDisplaySession,grantKlefLoopback,createMinimizedPage,backgroundPage,enterNeis,certificateRow,startupErrorCode};

// Only the setup command verifies the registered handler and checks for a running Edge.
async function autoWxs(profile,execFile=require('node:child_process').execFile){
  if(!profile?.dir||profile.wxsAuto!==true)return;
  try{
    const file=path.join(profile.dir,'Default','Preferences');
    if(fs.existsSync(file)){
      if(fs.realpathSync(file)!==file||!fs.lstatSync(file).isFile()||fs.lstatSync(file).nlink!==1)return;
      const data=JSON.parse(fs.readFileSync(file,'utf8'));
      if(data.protocol_handler?.allowed_origin_protocol_pairs?.[wxsSite]?.wxsclient===true)return;
    }
    await new Promise(resolve=>execFile('powershell.exe',
      ['-NoLogo','-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',
       path.join(__dirname,'setup-neis.ps1'),'-WxsProtocol','Remember'],
      {cwd:__dirname,windowsHide:true,timeout:22000,env:{...process.env,NEIS_NODE_EXE:process.execPath}},()=>resolve()));
  }catch{
    // Missing or unverifiable clients retain Edge's normal prompt. Login can still proceed.
  }
}
module.exports.autoWxs=autoWxs;
const wxsSite='https://klef.gwe.go.kr';
// Change one origin/scheme pair only while our dedicated profile is offline.
function wxsPreference(data,remember){
  const site=wxsSite;
  if(remember){
    const pairs=(data.protocol_handler??={}).allowed_origin_protocol_pairs??={};
    (pairs[site]??={}).wxsclient=true;
  }else{
    const pair=data.protocol_handler?.allowed_origin_protocol_pairs?.[site];
    if(pair)delete pair.wxsclient;
  }
}
module.exports.wxsPreference=wxsPreference;
async function setupWxsProfile(){
  const profile=JSON.parse(fs.readFileSync(path.join(root,'private/profile.json'),'utf8').replace(/^\uFEFF/,''));
  const owner=profile.person?.name??profile.profile?.name;
  if(!owner)fail('DEDICATED_SETUP_REQUIRED');
  const dir=profilePath(owner,root)?.dir;
  if(!dir)fail('DEDICATED_SETUP_REQUIRED');
  if(!process.argv[3])console.log(dir);
  else{
    const file=path.join(dir,'Default','Preferences');
    if(process.argv[3]==='Remember'&&!fs.existsSync(file)){
      // Only seed an empty dedicated profile. Never repair a damaged existing one here.
      if(fs.readdirSync(dir).length)fail('EDGE_PROFILE_PATH_INVALID');
      const first=await chromium.launchPersistentContext(dir,{channel:'msedge',headless:true,chromiumSandbox:true,timeout:15000});
      await first.close();
    }
    if(!['Remember','Forget'].includes(process.argv[3])||fs.realpathSync(file)!==file||
       !fs.lstatSync(file).isFile()||fs.lstatSync(file).nlink!==1)fail('EDGE_PROFILE_PATH_INVALID');
    const original=fs.readFileSync(file,'utf8'),data=JSON.parse(original);
    wxsPreference(data,process.argv[3]==='Remember');
    const next=JSON.stringify(data);
    if(next!==original){
      const temp=file+'.'+require('node:crypto').randomUUID();
      fs.writeFileSync(temp,next,{flag:'wx'});
      try{
        if(fs.readFileSync(file,'utf8')!==original)fail('EDGE_PROFILE_BUSY');
        fs.renameSync(temp,file);
      }finally{if(fs.existsSync(temp))fs.unlinkSync(temp);}
    }
    console.log('WXS_PROFILE_UPDATED');
  }
}
if(require.main===module && process.argv[2]==='wxs-profile')
  setupWxsProfile().catch(e=>{console.error(e.safeCode||'WXS_PROFILE_FAILED');process.exitCode=1;});
