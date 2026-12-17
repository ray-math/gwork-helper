'use strict';
const fail=code=>{throw Object.assign(Error(code),{safeCode:code});};
function validate(x){
  if(!Number.isInteger(x.frame)||x.frame<1||!Object.keys(x).every(k=>['op','frame','titles','term','receipt'].includes(k)))fail('PORTAL_INPUT_INVALID');
  if(x.op==='sources'&&!x.titles&&!x.term&&x.receipt===undefined)return x;
  const text=s=>typeof s==='string'&&s.trim()===s&&!!s&&s.length<=200&&!/[\x00-\x1f]/.test(s);
  if(x.op!=='readFiles'||!Array.isArray(x.titles)||!x.titles.length||x.titles.length>6||
    x.receipt!==undefined&&(x.titles.length!==1||typeof x.receipt!=='string'||!/^\d{1,12}$/.test(x.receipt))||
    !x.titles.every(text)||new Set(x.titles).size!==x.titles.length||
    x.term!==undefined&&(!text(x.term)||x.term.length>100))fail('PORTAL_INPUT_INVALID');
  return x;
}
function sources(){
  const visible=n=>n.getClientRects().length&&n.checkVisibility({visibilityProperty:true,opacityProperty:true});
  const all=(node,s)=>[...node.querySelectorAll(s)].filter(visible);
  const rows=all(document,'tbody tr').filter(n=>all(n,'a[title*="문서열기"],a.ellipsisTitle').length);
  const kind=n=>n.tagName==='A'&&n.protocol==='https:'&&n.origin===location.origin&&n.getAttribute('href')&&!n.getAttribute('href').startsWith('#')?'link':'control';
  const counts={};
  for(const r of rows){
    for(const n of all(r,'a,button,img,[role=button]')){
      const label=(n.getAttribute('alt')||n.title||n.textContent||'').trim();
      const tag=label.includes('문서열기')?'문서열기':label.match(/첨부|붙임|본문|ODT|PDF|파일|미리보기|문서정보|수신문서|공개|저장|다운로드/)?.[0];
      if(tag){const k=tag+'-'+kind(n);counts[k]=(counts[k]||0)+1;}
    }
  }
  const tools=[...new Set(all(document,'button,a,img,input[type=button]').filter(n=>!n.closest('tbody tr')||!rows.includes(n.closest('tr')))
    .map(n=>n.alt||n.title||n.value||n.textContent.trim()).filter(s=>s&&s.length<=22&&/저장|파일|본문|첨부|미리보기|다운로드|보기|붙임/.test(s)))].slice(0,15);
  return {rows:rows.length,counts,tools};
}

const fs=require('node:fs/promises'),path=require('node:path');
const {execFile}=require('node:child_process');
const {withTarget}=require('../../core/takeover.cjs');
function preview(file,term){
  return new Promise(resolve=>{
    const child=execFile('python',['-I','-B','-X','utf8',path.resolve(__dirname,'../../scripts/document-preview.py')],
      {windowsHide:true,timeout:12000,maxBuffer:32768},(err,out)=>{
        if(!err)try{return resolve(JSON.parse(out));}catch{}
        resolve({error:'PREVIEW_UNAVAILABLE'});
      });
    child.stdin.on('error',()=>{}).end(JSON.stringify({file,term}));
  });
}
async function run({page,frame,check,input,activeFrame,origin,outputDir}){
  validate(input);
  const guard=async()=>{
    await check();
    if(new URL(frame.url()).origin!==origin||!await activeFrame(page,frame))fail('DOCUMENT_TAB_INACTIVE');
  };
  await guard();
  if(input.op==='sources')return frame.evaluate(sources);
  const unique=async loc=>{if(await loc.count()!==1)fail('ATTACHMENT_AMBIGUOUS');return loc;};
  const items=[];
  if(!outputDir||!path.isAbsolute(outputDir)||(await fs.lstat(outputDir)).isSymbolicLink())fail('ACTION_OUTPUT_REQUIRED');
  const root=await fs.mkdtemp(path.join(outputDir,'read-'));
  try{
    for(const title of input.titles){
      await guard();
      const scope=input.receipt?frame.locator('tbody tr').filter({has:frame.locator('td[title$="-'+input.receipt+'"]:visible').filter({hasText:new RegExp('^\\s*'+input.receipt+'\\s*$')})}):frame;
      const link=scope.getByText(title,{exact:true}).and(frame.locator('a[title*="문서열기"]:visible'));
      const item={title,body:'NO_DIRECT_LINK',attachments:[]};
      if(input.receipt)item.receipt=input.receipt;
      items.push(item);
      if(await link.count()!==1){item.error='ROW_UNRESOLVED';continue;}
      const stamp=await link.getAttribute('title');
      const verify=async()=>{
        await guard();
        if(await link.count()!==1||await link.getAttribute('title')!==stamp)fail('PORTAL_TARGET_INVALID');
      };
      const tr=link.locator('xpath=ancestor::tr[1]');
      const dir=path.join(root,String(items.length));
      await fs.mkdir(dir);
      const add=async(result,role)=>{
        const record={name:path.basename(result.file),bytes:result.bytes};
        if(role==='body')item.body=record;else item.attachments.push(record);
        await check();
        Object.assign(record,await preview(result.file,input.term));
        await fs.unlink(result.file);
      };
      const target=tr.locator('a[href]:visible').filter({hasText:/^본문\s*(ODT|PDF)(?:\s*다운로드)?$/i});
      if(await target.count()===1&&await target.evaluate(n=>n.origin===location.origin&&n.protocol==='https:'&&(n.hasAttribute('download')||/\.(pdf|odt)$/i.test(n.pathname))&&!n.onclick&&!n.target&&!!n.getAttribute('href')&&!n.title.includes('문서열기'))){
        await verify();
        const bodyFormat=(await target.innerText()).toLowerCase().includes('odt')?'odt':'pdf';
        await add(await require('./portal-download.cjs').saveDocument(page,target,{origin,outputDir:dir,bodyFormat,
          beforeSave:verify,click:()=>withTarget(page,target,()=>target.click({timeout:3500}))}),'body');
      }
      const linked=tr.locator('a img[alt^="수신문서"]:visible');
      const icon=await linked.count()?linked:tr.locator('img[alt^="수신문서"]:visible');
      if(await icon.count()!==1){item.error='ATTACHMENT_VIEW_MISSING';continue;}
      try{
        await require('./attachment-view.cjs')({page,frame,link,origin,body:{file:path.join(dir,'_')},check:verify,unique,limit:4,receipt:input.receipt,onFile:file=>add(file,'attachment')});
      }catch(e){
        if(!/^(ATTACHMENT_|DOCUMENT_TYPE_UNSUPPORTED)/.test(e.safeCode||''))throw e;
        item.error=e.safeCode;
      }
    }
    await guard();
    return {items,verified:items.every(i=>!i.error&&i.body.text&&i.attachments.every(a=>a.text))};
  }finally{await fs.rm(root,{recursive:true,force:true});}
}
module.exports={validate,run};
