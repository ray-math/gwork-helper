// Refresh the stateless service adapters together, retaining the active session.
delete require.cache[require.resolve('../services/portal/lookup.cjs')];
delete require.cache[require.resolve('../services/edufine/progress-document.cjs')];
for(const file of ['../core/native-downloads.cjs','../services/portal/session.cjs','../services/edufine/portal-download.cjs','../services/edufine/attachment-view.cjs','../services/edufine/reader.cjs','../services/edufine/bulk.cjs','../services/edufine/budget.cjs','../services/edufine/account.cjs','../services/portal/menus.cjs','../services/edufine/portal-actions.cjs'])
  delete require.cache[require.resolve(file)];
const adapter=require('../services/edufine/portal-actions.cjs');
const home='https://gwe.eduptl.kr/bpm_man_mn00_001.do';
async function showHome(session,disconnected=()=>false){
  const pages=session.context.pages().filter(p=>!p.isClosed()&&p.url().split('#')[0]===home);
  let page=pages.includes(session.portal)?session.portal:pages[0];
  const reused=!!page;
  if(disconnected())return {ok:false,code:'SESSION_CONNECTION_LOST'};
  try{
    // Never redirect an unrelated work page or use an unverified login page.
    if(!page){
      page=await session.context.newPage();
      await page.goto(home,{waitUntil:'domcontentloaded',timeout:12000});
    }
    await page.locator('a.menuBtn').filter({hasText:/^나이스$/}).first().waitFor({state:'visible',timeout:6000});
    if(disconnected()||page.url().split('#')[0]!==home)throw Error();
    await session.showPage(page);
    session.portal=page;
    return {ok:true,reused,url:home};
  }catch{
    if(!reused&&page&&!page.isClosed()&&page.url().startsWith('https://gwe.eduptl.kr/bpm_lgn_'))
      await page.close().catch(()=>{});
    return {ok:false,code:'PORTAL_HOME_UNAVAILABLE'};
  }
}
// Only the automatic flyout. Download prompts, history and safety warnings stay intact.
async function quietDownloads({context,portal,main},show=false){
  const url='edge://settings/downloads';
  const source=[portal,main,...context.pages()].find(p=>p&&!p.isClosed()&&p.context()===context);
  if(!source)return {ok:false,code:'NO_SHARED_SESSION'};
  let page;
  try{
    page=await require('./headless-session.cjs').backgroundPage(context,source);
    await page.goto(url,{waitUntil:'domcontentloaded',timeout:5000});
    const toggle=page.locator('fluent-switch[aria-label="다운로드가 시작되면 다운로드 메뉴 표시"],fluent-switch[aria-label="Show downloads menu when a download starts"]');
    await toggle.waitFor({state:'attached',timeout:4500});
    const read=()=>toggle.evaluate(n=>n.checked,undefined,{timeout:1500});
    const current=await read();
    if(typeof current!=='boolean')throw Error();
    const changed=current!==show;
    if(page.url()!==url)throw Error();
    if(changed)await toggle.click({timeout:2000});
    for(let i=0;changed&&i<12&&await read()!==show;i++)await new Promise(r=>setTimeout(r,80));
    if(await read()!==show)throw Error();
    return {ok:true,downloadMenu:show,changed};
  }catch{return {ok:false,code:'DOWNLOAD_MENU_UNAVAILABLE'};}
  finally{
    if(page&&!page.isClosed()&&(page.url()===url||page.url().startsWith('about:blank#')))await page.close().catch(()=>{});
  }
}
const accessRequest=x=>x?.op==='neisAccess'&&Object.keys(x).length===1;
const restoreRequest=x=>x?.op==='restoreLogin'&&Object.keys(x).length===1;
async function restoreLogin(session,{disconnected=()=>false,exclusiveRestore}={}){
  let page=session.portal;
  const fail=safeCode=>{throw Object.assign(Error(safeCode),{safeCode});};
  if(!exclusiveRestore||!session.restorePortal)fail('HOST_UPDATE_REQUIRED');
  if(page?.isClosed()){
    const homes=session.context.pages().filter(p=>!p.isClosed()&&p.url().split('#')[0]===home);
    if(homes.length>1)fail('PORTAL_PAGE_REQUIRED');
    if(homes.length)session.portal=page=homes[0];
    else{
      if(!session.reopenPortal)fail('HOST_UPDATE_REQUIRED');
      if(disconnected())fail('SESSION_CONNECTION_LOST');
      await session.reopenPortal(disconnected);
      return {ok:true,restored:true,reopened:true};
    }
  }
  if(!page||page.url().split('#')[0]!==home)fail('PORTAL_HOME_UNAVAILABLE');
  const guard=await require('../core/takeover.cjs').installTakeover(page);
  const check=async()=>{
    await guard.beforeStep();
    if(disconnected()||page.url().split('#')[0]!==home)fail('VIEW_CHANGED');
    const dialogs=page.getByRole('dialog');
    if(await dialogs.count()!==1||!await dialogs.filter({hasText:/정보보호를 위해 업무포털을 로그아웃하였습니다/}).isVisible())
      fail('PORTAL_EXPIRY_UNCONFIRMED');
  };
  await guard.begin();
  try{
    await check();
    await session.restorePortal(check);
    await check();
    if(await guard.portalReload()!=='idle')fail('PORTAL_WORK_ACTIVE');
    await page.reload({waitUntil:'domcontentloaded',timeout:15000});
    if(page.url().split('#')[0]!==home)fail('PORTAL_HOME_UNAVAILABLE');
    await page.locator('a.menuBtn').filter({hasText:/^나이스$/}).first().waitFor({state:'visible',timeout:6000});
    await require('../services/portal/session.cjs').checkPortalLogin(page);
    return {ok:true,restored:true,state:await guard.state()};
  }finally{await guard.end();}
}
const quietRequest=x=>['quietDownloads','showDownloadMenu'].includes(x?.op)&&Object.keys(x).length===1;
module.exports={...adapter,showHome,quietDownloads,
  validate(x){
    if(quietRequest(x)||restoreRequest(x)||accessRequest(x))return x;
    if(x?.pages!==undefined){
      const {pages,...base}=x;
      if(!['inspect','bulk','brief','menus','rows'].includes(base.op)||base.page!==undefined||
         !Array.isArray(pages)||pages.length<2||pages.length>3||new Set(pages).size!==pages.length||
         !pages.every(n=>Number.isSafeInteger(n)&&n>=0))
        throw Object.assign(Error('PORTAL_INPUT_INVALID'),{safeCode:'PORTAL_INPUT_INVALID'});
      for(const page of pages)adapter.validate({...base,page});
      return x;
    }
    return adapter.validate(x);
  },
  run(session,command,input,options){
  if(command==='portal'&&accessRequest(input)){
    const {access}=require('../core/neis-access.cjs');
    return access(session.main).then(neis=>({ok:true,neis}));
  }
  if(input?.pages!==undefined)return {ok:false,code:'HOST_UPDATE_REQUIRED'};
  if(command==='portal'&&restoreRequest(input))return restoreLogin(session,options);
  if(command==='portal'&&quietRequest(input))return quietDownloads(session,input.op==='showDownloadMenu');
  if(command==='portal'&&input?.op==='showHome'&&Object.keys(input).length===1)
    return showHome(session,options?.disconnected);
  return adapter.run(session,command,input,options);
}};
