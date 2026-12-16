'use strict';

const visible=locator=>locator.filter({visible:true});
const fail=code=>{throw Object.assign(new Error(code),{safeCode:code});};

async function preparePortalLogin(page,{clickLogin=false}={}){
  // The portal initializes its certificate client and then shows announcements.
  // Wait for the loader, and dismiss only the announcement we have inspected.
  try{
    await page.waitForFunction(()=>[...document.querySelectorAll('.isloading-overlay')].every(el=>
      !el.getClientRects().length||getComputedStyle(el).visibility==='hidden'),null,{timeout:10000});
  }catch{fail('PORTAL_LOADING_TIMEOUT');}
  const close=visible(page.locator('.modal-hidden')
    .filter({has:visible(page.getByText('나이스 상담센터 만족도 조사 안내',{exact:true}))})
    .getByRole('button',{name:'전체닫기',exact:true}));
  const count=await close.count();
  if(count>1)fail('PORTAL_NOTICE_CLOSE_NOT_UNIQUE');
  if(count===1){
    await close.click({timeout:3000});
    await close.waitFor({state:'hidden',timeout:3000});
  }
  // A new or unrecognized blocking dialog must stop the run, never be bypassed.
  try{await visible(page.locator('#btnLgn')).click({trial:!clickLogin,timeout:4000});}
  catch{fail('PORTAL_LOGIN_BLOCKED');}
}

module.exports={preparePortalLogin};
