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
async function openService(session,command,index){
  const origin=origins[command],{portal,context}=session;
  const pages=()=>context.pages().filter(p=>allowed(p,origin));
  if(!pages().length&&command==='edufine'&&!index){
    if(!allowed(portal,origins.portal))fail('PORTAL_UNAVAILABLE');
    const guard=await installTakeover(portal);
    await guard.begin();
    try{
      const link=await unique(portal.locator('a.menuBtn').filter({hasText:/^\s*(K\s*[-·]?\s*)?에듀파인\s*$/i}));
      const opened=context.waitForEvent('page',{timeout:10000}).catch(()=>null);
      await withTarget(portal,link,()=>link.click({timeout:4000}));
      const page=await opened;
      if(page)await page.waitForURL(u=>u.origin===origin,{timeout:14000,waitUntil:'domcontentloaded'}).catch(()=>{});
      await guard.beforeStep();
    }finally{await guard.end();}
  }
  const targets=pages();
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
module.exports={allowed,unique,openService,origins};
