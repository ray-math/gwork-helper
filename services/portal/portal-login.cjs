'use strict';

const visible=locator=>locator.filter({visible:true});
const fail=code=>{throw Object.assign(new Error(code),{safeCode:code});};

// Poll only before an action. In particular, never retry a real login click
// after a timeout because the certificate client may already be starting.
async function waitForPortal(page,{clickLogin=false,verifyOrigin=async()=>{},timeout},afterClick){
  const loader=visible(page.locator('.isloading-overlay'));
  const modal=visible(page.locator('#kc_dialog_default'));
  const login=visible(page.locator('#btnLgn'));
  const panels=visible(page.locator('.modal-hidden'));
  const close=visible(panels
    .filter({has:visible(page.getByText(/^(나이스 상담센터 만족도 조사 안내|업무포털 공지사항|나이스 공지사항|업무포털 시스템 점검 안내|나이스 시스템 점검 안내)$/))})
    .getByRole('button',{name:'전체닫기',exact:true}));
  const deadline=Date.now()+timeout;
  let readySince,blockedSince,closed=false;
  for(;;){
    await verifyOrigin();
    const dialogs=await modal.count();
    if(dialogs>1)fail('CERT_MODAL_NOT_UNIQUE');
    if(await loader.count()){
      if(Date.now()>=deadline)fail('PORTAL_LOADING_TIMEOUT');
      readySince=blockedSince=undefined;
    }else{
      const notices=await close.count();
      if(notices>1)fail('PORTAL_NOTICE_CLOSE_NOT_UNIQUE');
      if(notices){
        if(dialogs)return;
        if(await panels.count()!==1||
           await panels.locator('input:checked,input:not([type=checkbox]):not([type=hidden]),textarea:not([readonly]),select,iframe,[contenteditable=true],[role=alertdialog]').count()||
           await panels.getByRole('button').filter({visible:true}).count()!==1||
           await page.locator('input[type=password]:visible,[role=alertdialog]:visible').count())fail('PORTAL_LOGIN_BLOCKED');
        if(closed)fail('PORTAL_LOGIN_BLOCKED');
        await verifyOrigin();
        try{
          await close.click({timeout:3000});
          await close.waitFor({state:'hidden',timeout:3000});
        }catch{fail('PORTAL_LOGIN_BLOCKED');}
        closed=true;
        readySince=blockedSince=undefined;
        continue;
      }
      if(dialogs===1)return;
      if(afterClick){
        if(Date.now()>=deadline)fail('CERT_CLIENT_NOT_READY');
      }else{
        const buttons=await login.count();
        if(buttons>1)fail('PORTAL_LOGIN_NOT_UNIQUE');
        blockedSince??=Date.now();
        if(Date.now()>=deadline||Date.now()-blockedSince>=4000)
          fail(buttons?'PORTAL_LOGIN_BLOCKED':'PORTAL_LOGIN_MISSING');
        // Announcements and automatic certificate prompts can follow the loader.
        let actionable=false;
        if(buttons){
          try{await login.click({trial:true,timeout:300});actionable=true;}
          catch(error){if(error.name!=='TimeoutError')fail('PORTAL_LOGIN_BLOCKED');}
        }
        if(!actionable)readySince=undefined;
        else{
          readySince??=Date.now();
          if(Date.now()-readySince>=300){
            await verifyOrigin();
            if(await modal.count()||await loader.count()||await close.count())continue;
            if(clickLogin){
              try{await login.click({timeout:1000});}
              catch{fail('PORTAL_LOGIN_BLOCKED');}
            }
            return;
          }
        }
      }
    }
    await page.waitForTimeout(80);
  }
}

function preparePortalLogin(page,options={}){
  return waitForPortal(page,{timeout:10000,...options},false);
}
function waitForCertificateDialog(page,options={}){
  return waitForPortal(page,{timeout:8000,...options},true);
}

module.exports={preparePortalLogin,waitForCertificateDialog};
