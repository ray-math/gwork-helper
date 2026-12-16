'use strict';
const path=require('node:path');
const {saveDocument}=require('./portal-download.cjs');
const {withTarget}=require('../../core/takeover.cjs');
const fail=safeCode=>{throw Object.assign(new Error(safeCode),{safeCode});};

// Wait for a fresh child navigation so a previous selection cannot supply files.
async function openChild(page,parent,link,origin,check){
  await check();
  const child=page.waitForEvent('framenavigated',{
    predicate:f=>f.parentFrame()===parent&&URL.canParse(f.url())&&new URL(f.url()).origin===origin,
    timeout:9000
  }).catch(()=>null);
  await withTarget(page,link,()=>link.click({timeout:4000}));
  const frame=await child;
  if(!frame)fail('ATTACHMENT_VIEW_MISSING');
  await frame.waitForLoadState('domcontentloaded',{timeout:6000});
  return frame;
}

module.exports=async function saveAttachments({page,frame,link,origin,body,check,unique,only}){
  const tr=link.locator('xpath=ancestor::tr[1]');
  const icons=tr.locator('a img[alt*="수신문서"]');
  const icon=await unique(await icons.count()?icons:tr.locator('img[alt*="수신문서"]'));
  const alt=await icon.getAttribute('alt');
  if(alt==='수신문서'){if(only?.length)fail('ATTACHMENT_NOT_FOUND');return [];}
  if(!alt.includes('첨부'))fail('ATTACHMENT_VIEW_MISSING');
  const info=await openChild(page,frame,icon,origin,check);
  const tab=await unique(info.locator('a').filter({hasText:/^\s*붙임파일\s*$/}));
  const files=await openChild(page,info,tab,origin,check);
  const links=files.locator('tbody tr').filter({has:files.locator('input[type=checkbox]')}).locator('a:visible');
  await links.first().waitFor({state:'visible',timeout:4000});
  const names=(await links.allInnerTexts()).map(s=>s.trim());
  if(!names.length||names.some(n=>!n)||new Set(names).size!==names.length)fail('ATTACHMENT_AMBIGUOUS');
  if(only?.some(n=>!names.includes(n)))fail('ATTACHMENT_NOT_FOUND');
  const saved=[];
  for(const expectedName of names){
    if(only&&!only.includes(expectedName))continue;
    await check();
    if(new URL(files.url()).origin!==origin)fail('ATTACHMENT_VIEW_CHANGED');
    const target=await unique(files.getByText(expectedName,{exact:true}).and(links));
    if(!/\.(pdf|hwp|hwpx|docx|xlsx|pptx)$/i.test(expectedName))fail('DOCUMENT_TYPE_UNSUPPORTED');
    const click=()=>withTarget(page,target,()=>target.click({timeout:4000}));
    saved.push(await saveDocument(page,target,{origin,expectedName,outputDir:path.dirname(body.file),click,beforeSave:check}));
  }
  return saved;
};
