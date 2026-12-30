'use strict';

const {withTarget,installTakeover}=require('../../core/takeover.cjs');
const fail=code=>{throw Object.assign(Error(code),{safeCode:code});};

async function run({page,frame,input,check}){
  const title=frame.locator('td a').filter({visible:true,hasText:input.row});
  if(await title.count()!==1||await title.innerText()!==input.row)fail('PROGRESS_DOCUMENT_AMBIGUOUS');
  const row=title.locator('xpath=ancestor::tr[1]');
  const read=()=>row.evaluate(tr=>{
    const cells=[...tr.cells].map(c=>c.innerText.trim());
    const table=tr.closest('table');
    const headers=[...table.querySelectorAll('th')].map(c=>c.innerText.trim());
    if(headers.length!==cells.length)return null;
    const get=h=>cells[headers.indexOf(h)];
    return {title:get('제목'),author:get('기안(담당)자'),created:get('기안일시'),status:get('진행상태'),recipient:get('수신/발신')};
  });
  const verify=async()=>{
    const s=await read();
    if(!s||s.title!==input.row||s.author!==input.author||s.created?.split(' ')[0]!==input.date||!s.status)fail('PROGRESS_DOCUMENT_CHANGED');
    return s;
  };
  const state=await verify();
  if(input.op==='progressDocument')return state;
  const recall=input.op!=='rewriteDocument';
  if(!(recall?/^진행(?:\s*\([^()]+\))?$/:/^회수(?:\s*\([^()]+\))?$/).test(state.status))fail('PROGRESS_STATE_CHANGED');
  const selected=row.locator('xpath=ancestor::table[1]').locator('tbody input[type=checkbox]:checked');
  const box=row.locator('input[type=checkbox]');
  if(await box.count()!==1||!await box.isEnabled()||await selected.count()>(await box.isChecked()?1:0))fail('PROGRESS_SELECTION_AMBIGUOUS');
  await check();
  if(input.op==='confirmRecall'){
    if(await selected.count()!==1||!await box.isChecked())fail('PROGRESS_SELECTION_AMBIGUOUS');
    const candidates=page.context().pages().filter(p=>p.url().split('?')[0]===new URL('/bms/cz/cb/viw/retrieveRtrvlScrin.do',page.url()).href);
    if(candidates.length!==1||await candidates[0].opener()!==page)fail('RECALL_OPINION_WINDOW_REQUIRED');
    const popup=candidates[0],guard=await installTakeover(popup);
    await guard.begin();
    try{
      const label=popup.locator('th').filter({visible:true,hasText:/^\s*\*?\s*회수의견\s*$/});
      const field=label.locator('xpath=ancestor::tr[1]').locator('textarea:visible');
      const confirm=popup.locator('a,button').filter({visible:true,hasText:/^\s*확인\s*$/});
      if(await label.count()!==1||await field.count()!==1||!await field.isEditable()||await confirm.count()!==1)fail('RECALL_OPINION_UNAVAILABLE');
      const original=await field.inputValue();
      if(original&&original!==input.reason)fail('RECALL_OPINION_CHANGED');
      if(!original)await withTarget(popup,field,()=>field.fill(input.reason));
      if(await field.inputValue()!==input.reason||(await verify()).status!==state.status||await selected.count()!==1||!await box.isChecked())fail('PROGRESS_DOCUMENT_CHANGED');
      await check();await guard.beforeStep();
      try{await withTarget(popup,confirm,()=>confirm.click({timeout:3500}));}
      catch(e){if(!popup.isClosed())throw e;}
    }finally{if(!popup.isClosed())await guard.end();}
    return {requested:'회수의견 확인',needsInspection:true};
  }
  if(!await box.isChecked()){
    const hit=await box.isVisible()?box:box.locator('xpath=parent::td').locator('label.listChkBox:visible');
    if(await hit.count()!==1)fail('PROGRESS_SELECTION_AMBIGUOUS');
    await withTarget(page,hit,()=>hit.click({timeout:2500}));
  }
  const label=recall?'회수':'재작성';
  const button=frame.locator('a,button').filter({visible:true,hasText:new RegExp('^\\s*'+label+'\\s*$')});
  if(await button.count()!==1||!await button.isEnabled()||await selected.count()!==1||!await box.isChecked()||
     (await verify()).status!==state.status)fail('PROGRESS_ACTION_UNAVAILABLE');
  await check();
  let confirmation;
  let notice;
  const onDialog=async dialog=>{
    const message=dialog.message().trim();
    const expected=recall?/^(?:(?:선택한|선택하신|해당|결재진행중인)\s*)?(?:(?:문서|기안문)(?:를|을)\s*)?회수\s*하시겠습니까\s*\?$/:
      /^(?:(?:선택한|선택하신|해당)\s*)?(?:문서를\s*)?재작성\s*하시겠습니까\s*\?$/;
    if(dialog.type()==='confirm'&&expected.test(message)){
      confirmation='confirmed';
      await dialog.accept();
    }else{
      confirmation='unexpected';
      notice=message.slice(0,300);
      await dialog.dismiss();
    }
  };
  page.on('dialog',onDialog);
  try{
    await withTarget(page,button,()=>button.click({timeout:4000}));
  }finally{page.off('dialog',onDialog);}
  return {requested:label,confirmation:confirmation||'inspect',...(notice?{notice}:{}),needsInspection:true};
}
module.exports={run};
