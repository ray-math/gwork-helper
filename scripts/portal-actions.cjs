// Refresh the stateless service adapters together, retaining the active session.
delete require.cache[require.resolve('../services/portal/lookup.cjs')];
for(const file of ['../services/edufine/portal-download.cjs','../services/edufine/attachment-view.cjs','../services/edufine/reader.cjs','../services/edufine/bulk.cjs','../services/edufine/budget.cjs','../services/portal/menus.cjs','../services/edufine/portal-actions.cjs'])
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
async function quietDownloads({context,portal,main}){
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
    const changed=await read()===true;
    if(page.url()!==url)throw Error();
    if(changed)await toggle.click({timeout:2000});
    for(let i=0;changed&&i<12&&await read()===true;i++)await new Promise(r=>setTimeout(r,80));
    if(await read()!==false)throw Error();
    return {ok:true,downloadMenu:false,changed};
  }catch{return {ok:false,code:'DOWNLOAD_MENU_UNAVAILABLE'};}
  finally{
    if(page&&!page.isClosed()&&(page.url()===url||page.url().startsWith('about:blank#')))await page.close().catch(()=>{});
  }
}
const quietRequest=x=>x?.op==='quietDownloads'&&Object.keys(x).length===1;
module.exports={...adapter,showHome,quietDownloads,
  validate:x=>quietRequest(x)?x:adapter.validate(x),
  run(session,command,input,options){
  if(command==='portal'&&quietRequest(input))return quietDownloads(session);
  if(command==='portal'&&input?.op==='showHome'&&Object.keys(input).length===1)
    return showHome(session,options?.disconnected);
  return adapter.run(session,command,input,options);
}};
