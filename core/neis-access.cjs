'use strict';
const main='https://gwe.neis.go.kr/jsp/main.jsp';
async function access(page){
  if(!page||page.isClosed())return 'closed';
  if(![main,'https://gwe.neis.go.kr/'].includes(page.url().split('#')[0]))return 'outside';
  const dialogs=page.locator('[role=dialog]:visible,[role=alertdialog]:visible,dialog[open]:visible');
  const texts=(await dialogs.allInnerTexts()).map(s=>s.replace(/\s+/g,''));
  if(texts.some(t=>/^(안내)?(?:정보보호를위해|세션DB정보가없어)시스템을종료합니다[.]?(확인)?$/.test(t)))return 'expired';
  if(texts.some(t=>/접속시간.*연장하시겠습니까/.test(t)))return 'expiryPrompt';
  if(texts.length)return 'dialog';
  if(await page.getByRole('button',{name:'로그아웃',exact:true}).filter({visible:true}).count())return 'ready';
  return 'loading';
}
const fail=safeCode=>{throw Object.assign(Error(safeCode),{safeCode});};
async function waitForTask(page,timeout=12000){
  // A session-ending notice can cover a still visible logout button.
  const signOut=page.getByRole('button',{name:'로그아웃',exact:true}).filter({visible:true});
  const notice=page.locator('[role=dialog]:visible,[role=alertdialog]:visible,dialog[open]:visible');
  await signOut.or(notice).first().waitFor({state:'visible',timeout}).catch(e=>{
    if(page.isClosed())fail('TAB_CLOSED');
    if(e.name==='TimeoutError')fail('TAB_LOAD_TIMEOUT');
    throw e;
  });
  if(page.url().split('#')[0]!==main)fail('TAB_LOGIN_REQUIRED');
  const state=await access(page);
  if(state==='expired')fail('NEIS_SESSION_EXPIRED');
  if(state==='expiryPrompt')fail('NEIS_EXTENSION_REQUIRED');
  if(state==='dialog')fail('TAB_DIALOG_BLOCKED');
  if(state!=='ready')fail('SESSION_NOT_READY');
}
module.exports={access,main,waitForTask};
