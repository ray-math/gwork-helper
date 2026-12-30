'use strict';
const {withStableTarget}=require('./stable-target.cjs');
const {main}=require('./neis-access.cjs');
const fail=safeCode=>{throw Object.assign(Error(safeCode),{safeCode});};

// Evaluate twice on the very same element, including immediately before
// clicking. Never infer consent from the label of a button alone.
function classify(button){
  const selector='[role=dialog],[role=alertdialog],dialog[open]';
  const dialog=button.closest(selector);
  const visible=e=>!!e.getClientRects().length&&getComputedStyle(e).visibility==='visible';
  if(!button.isConnected||!dialog||!visible(button)||!visible(dialog)||
     [...document.querySelectorAll(selector)].filter(visible).length!==1||
     button.closest('form,a[href]')||button.form||button.disabled||
     button.getAttribute('aria-disabled')==='true'||
     dialog.querySelector('input,textarea,select,iframe,object,embed,a[href],form,[contenteditable],[role=checkbox],[role=textbox],[role=link]')||
     dialog.querySelectorAll('button,[role=button]').length!==1)return null;
  const label=button.innerText.trim();
  if(!/^(확인|닫기)$/.test(label)||button.getAttribute('aria-label')&&button.getAttribute('aria-label')!==label)return null;
  const msg=dialog.innerText.replace(/\s/g,'');
  if(!msg.endsWith(label))return null;
  const body=msg.slice(0,-label.length).replace(/^(안내|알림|정보)/,'');
  if(/^(조회된(자료가|데이터가|내역이|결과가)없습니다|조회결과가없습니다|검색된(자료|데이터)가없습니다)\.?$/.test(body))return 'noRows';
  if(/^(조회가완료되었습니다|조회되었습니다|검색이완료되었습니다)\.?$/.test(body))return 'readComplete';
  return null;
}
function official(page,service){
  const url=page.url().split('#')[0];
  if(service==='edufine')return url==='https://klef.gwe.go.kr/keris_ui/main.do';
  return [main,'https://gwe.neis.go.kr/'].includes(url);
}
async function candidate(page,service){
  if(!official(page,service))return;
  const panel=page.locator('[role=dialog]:visible,[role=alertdialog]:visible,dialog[open]:visible');
  if(await panel.count()!==1)return;
  const button=panel.getByRole('button',{name:/^(확인|닫기)$/}).filter({visible:true});
  if(await button.count()!==1)return;
  const kind=await button.evaluate(classify,undefined,{timeout:500}).catch(()=>null);
  if(kind)return {kind,button,panel};
}
async function clearReadNotice(page,beforeStep,service){
  const found=await candidate(page,service);
  if(!found)return;
  const {kind,button,panel}=found;
  await beforeStep();
  await withStableTarget(page,button,{timeout:800},async target=>{
    await beforeStep();
    if(!official(page,service)||
       await target.evaluate(classify)!==kind)fail('VIEW_CHANGED');
    await target.click({timeout:1200});
  });
  await panel.waitFor({state:'hidden',timeout:1200}).catch(()=>fail('TAB_DIALOG_BLOCKED'));
  await beforeStep();
  return kind;
}
module.exports={candidate,clearReadNotice};
