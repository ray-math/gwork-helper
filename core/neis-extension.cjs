'use strict';

const {readFileSync}=require('node:fs');
const path=require('node:path');
const {access,main}=require('./neis-access.cjs');
const {withTarget}=require('./takeover.cjs');

function enabled(){
  try{
    return JSON.parse(readFileSync(path.join(__dirname,'../my/neis-session.json'),'utf8')).extendOnRequest===true;
  }catch{return false;}
}

const pending=new WeakSet();
const fail=safeCode=>{throw Object.assign(new Error(safeCode),{safeCode});};
const question=/접속\s*시간\s*을?\s*연장\s*하시겠습니까\s*\?/;
const visible=locator=>locator.filter({visible:true});

async function extendSession(page,beforeStep){
  if(await access(page)!=='expiryPrompt'){pending.delete(page);return false;}
  if(pending.has(page)||![main,'https://gwe.neis.go.kr/'].includes(page.url().split('#')[0]))
    fail('NEIS_EXTENSION_REQUIRED');
  const notice=page.locator('[role=dialog]:visible,[role=alertdialog]:visible,dialog[open]:visible')
    .filter({hasText:question});
  const button=visible(notice.getByRole('button',{name:'연장',exact:true}));
  const end=visible(notice.getByRole('button',{name:'종료',exact:true}));
  if(await notice.count()!==1||await button.count()!==1||await end.count()!==1)
    fail('NEIS_EXTENSION_REQUIRED');
  await beforeStep();
  if(await access(page)!=='expiryPrompt')fail('VIEW_CHANGED');
  if(pending.has(page))fail('NEIS_EXTENSION_REQUIRED');
  pending.add(page);
  try{
    await withTarget(page,button,()=>button.click({timeout:2500}));
    await notice.waitFor({state:'hidden',timeout:3000});
  }catch(error){
    if(error.name!=='TimeoutError')throw error;
    fail('NEIS_EXTENSION_REQUIRED');
  }
  const state=await access(page);
  if(state==='expired')fail('NEIS_SESSION_EXPIRED');
  if(!['ready','dialog'].includes(state))fail('NEIS_EXTENSION_REQUIRED');
  await beforeStep();
  pending.delete(page);
  return true;
}

module.exports={enabled,extendSession};
