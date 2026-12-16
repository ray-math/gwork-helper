// Refresh the stateless service adapters together, retaining the active session.
delete require.cache[require.resolve('../services/portal/lookup.cjs')];
for(const file of ['../services/edufine/bulk.cjs','../services/edufine/budget.cjs','../services/portal/menus.cjs','../services/edufine/portal-actions.cjs'])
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
module.exports={...adapter,showHome,run(session,command,input,options){
  if(command==='portal'&&input?.op==='showHome'&&Object.keys(input).length===1)
    return showHome(session,options?.disconnected);
  return adapter.run(session,command,input,options);
}};
