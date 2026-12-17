'use strict';
const {installTakeover,withTarget}=require('../../core/takeover.cjs');
const origins={portal:'https://gwe.eduptl.kr',edufine:'https://klef.gwe.go.kr'};
const fail=safeCode=>{throw Object.assign(new Error(safeCode),{safeCode});};
const allowed=(page,origin)=>!page.isClosed?.()&&URL.canParse(page.url())&&new URL(page.url()).origin===origin;
async function unique(locator){
  const list=locator.filter({visible:true});
  await list.first().waitFor({state:'visible',timeout:3500}).catch(()=>fail('PORTAL_NOT_FOUND'));
  if(await list.count()!==1)fail('PORTAL_AMBIGUOUS');
  return list;
}
async function checkPortalLogin(page){
  const expired=page.getByRole('dialog').filter({hasText:/정보보호를 위해 업무포털을 로그아웃하였습니다/});
  if(await expired.first().isVisible())fail('PORTAL_LOGIN_EXPIRED');
}
async function openService(session,command,index){
  const origin=origins[command],{portal,context}=session;
  const pages=()=>context.pages().filter(p=>allowed(p,origin));
  if(!pages().length&&command==='edufine'&&!index){
    if(!portal||portal.isClosed())fail('PORTAL_HOME_CLOSED');
    if(!allowed(portal,origins.portal))fail('PORTAL_UNAVAILABLE');
    const guard=await installTakeover(portal);
    await guard.begin();
    try{
      await checkPortalLogin(portal);
      const link=await unique(portal.locator('a.menuBtn').filter({hasText:/^\s*(K\s*[-·]?\s*)?에듀파인\s*$/i}));
      const opened=context.waitForEvent('page',{timeout:10000}).catch(()=>null);
      try{await withTarget(portal,link,()=>link.click({timeout:4000}));}
      catch(e){
        if(e.safeCode)throw e;
        if(portal.isClosed())fail('PORTAL_UNAVAILABLE');
        const blocked=await link.evaluate(el=>{
          const r=el.getBoundingClientRect(),top=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);
          return top&&!el.contains(top);
        },null,{timeout:600}).catch(()=>false);
        fail(blocked?'PORTAL_LINK_OBSCURED':e.name==='TimeoutError'?'PORTAL_LINK_TIMEOUT':'PORTAL_LINK_FAILED');
      }
      const page=await opened;
      if(page)await page.waitForURL(u=>u.origin===origin,{timeout:14000,waitUntil:'domcontentloaded'}).catch(()=>{});
      await guard.beforeStep();
    }finally{await guard.end();}
  }
  const targets=pages();
  if(command==='portal'&&!targets.length&&portal?.isClosed())fail('PORTAL_HOME_CLOSED');
  if(index===undefined&&targets.length>1)fail('PORTAL_PAGE_REQUIRED');
  const page=targets[index??0];
  if(!page)fail('PORTAL_UNAVAILABLE');
  // The SSO redirect must finish before installing the document-local guard.
  if(command==='edufine'&&!index&&new URL(page.url()).pathname!=='/html/install.html'){
    await page.getByRole('button',{name:'업무메뉴',exact:true}).first()
      .waitFor({state:'visible',timeout:12000}).catch(()=>fail('PORTAL_ENTRY_PENDING'));
    if(!allowed(page,origin))fail('PORTAL_UNAVAILABLE');
  }
  return page;
}
module.exports={checkPortalLogin,allowed,unique,openService,origins};
