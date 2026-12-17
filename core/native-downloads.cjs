'use strict';
// Only people use the Edge download manager. AI reads a specific resource directly.
function fail(safeCode){return Object.assign(Error(safeCode),{safeCode});}
async function enable(context,cdp,browserContextId){
  await cdp.send('Browser.setDownloadBehavior',{behavior:'default',eventsEnabled:true,...(browserContextId?{browserContextId}:{})});
}
// Read only a verified same-origin link or export form. No tab-wide
// interception: a person can click that very link while this request runs.
async function checkOwner(page){
  const guard=globalThis[Symbol.for('gwork-helper.takeover.pages')]?.get(page);
  if(guard&&await guard.api.state()==='paused')throw fail('MANUAL_CONTROL');
}
async function directFile(page,{target,origin,check,expectedName},timeout){
  if(!target?.evaluateHandle||!origin)return;
  await checkOwner(page);
  if(check)await check();
  await checkOwner(page);
  const handle=await target.evaluateHandle(async(n,{origin,timeout,expectedName})=>{
    if(location.origin!==origin||!n.isConnected||n.closest('[aria-disabled=true],[disabled]'))return null;
    const a=n.closest('a[href]');
    const button=n.closest('button');
    // Only a literal file location on the requested export control, never execute its script.
    const locationOnly=button?.getAttribute('onclick')?.match(/^\s*(?:window\.)?location\.href\s*=\s*(['"])([^'"\\\r\n]+)\1\s*;?\s*$/);
    let url,init={},name=a?.download;
    const format=button?.title==='PDF 파일로 저장'?'pdf':button?.title==='Microsoft Excel 파일로 저장'?'xls':null;
    if(format&&!locationOnly&&location.pathname==='/thirdparty/crownix/crownixhtml.jsp'){
      const viewer=window.m2soft?.crownix?.Viewer?.prototype;
      if(!viewer?.downloadFile||!(viewer.getTotalPage()>0)||!button.getClientRects().length||
        ![...document.scripts].some(s=>!s.src&&/downloadProtocolFile\s*:\s*true\b/.test(s.text)))return null;
      // Crownix builds this form inside downloadFile. Intercept only that synchronous
      // submit in this report frame and restore the method before any await.
      const proto=HTMLFormElement.prototype,submit=proto.submit;
      try{
        proto.submit=function(){
          if(this.id!=='crownix-protocol-file-form'||this.method!=='post'||this.target!=='crownix-pdf-viewer')throw Error('REPORT_FORM_CHANGED');
          const dest=new URL(this.action),body=new URLSearchParams(new FormData(this));
          if(dest.origin!==origin||dest.pathname!=='/report/service'||body.get('export_type')!==format||body.get('protocol')!=='file')return;
          url=dest;init={method:'POST',body};
        };
        viewer.downloadFile(format);
      }finally{proto.submit=submit;}
      if(!url)return null;
      name='report.'+format;
    }else if(a&&expectedName&&location.pathname==='/bms/cz/cb/viw/retrieveAtchmnfl.do'&&a.innerText.trim()===expectedName){
      const args=a.getAttribute("onclick")?.match(/^\s*doCallExtViewAttch\(\s*"([^"\\]+)"\s*,\s*"([^"\\]+)"\s*,\s*"(\d+)"\s*,\s*"(\d+)"\s*\)\s*;?\s*$/);
      const form=document.forms.namedItem('aform');
      if(!args||args[2]!==expectedName||args[3]==='60'||!form||form.method!=='post'||
        !String(window.goSubmit).includes('document.aform.submit()')||typeof window.doCallExtViewAttch!=='function')return null;
      // Keep the site's permission checks and access logging. Only this synchronous
      // form submission belongs to our call. Restore it before yielding to user input.
      const old=Object.getOwnPropertyDescriptor(form,'submit');
      let body;
      try{
        Object.defineProperty(form,'submit',{configurable:true,value:()=>{
          const dest=new URL(form.action),data=new URLSearchParams(new FormData(form));
          if(dest.origin===origin&&dest.pathname==='/bms/cz/cb/viw/retrieveViwAtchmnfl.do'&&
            data.get('OBJID')===args[1]&&data.get('FILENAME')===expectedName&&data.get('FTYPE')===args[3]&&data.get('ORDER')===args[4]){
            url=dest;body=data;
          }
        }});
        window.doCallExtViewAttch(...args.slice(1));
      }finally{if(old)Object.defineProperty(form,'submit',old);else delete form.submit;}
      if(!body)return null;
      init={method:'POST',body};
    }else{
      if(a&&(a.closest('[onclick]')||a.onclick||a.hasAttribute('ping')))return null;
      if(!a&&!locationOnly)return null;
      url=new URL(a?a.href:locationOnly[2],document.baseURI);
      if(a&&!a.hasAttribute('download')&&!/\.(pdf|xlsx?|hwpx?|odt|docx|pptx)$/i.test(url.pathname))return null;
    }
    if(url.origin!==origin||url.username||url.password||!['https:','blob:'].includes(url.protocol))return null;
    if(url.href.split('#')[0]===location.href.split('#')[0])return null;
    const res=await fetch(url.href,{...init,cache:'no-store',credentials:'same-origin',mode:'same-origin',redirect:'error',signal:AbortSignal.timeout(timeout)});
    if(res.status!==200||!res.body||Number(res.headers.get('content-length'))>52428800)throw Error('FILE_RESPONSE_INVALID');
    return {url:init.method?url.origin+url.pathname:url.href,name,disposition:res.headers.get('content-disposition'),reader:res.body.getReader()};
  },{origin,timeout,expectedName},{timeout:timeout+1000});
  let closed=false;
  const dispose=async()=>{
    if(closed)return;
    closed=true;
    await handle.evaluate(v=>v?.reader.cancel()).catch(()=>{});
    await handle.dispose().catch(()=>{});
  };
  try{
    const info=await handle.evaluate(v=>v&&({url:v.url,name:v.name,header:v.disposition||''}));
    if(!info){await dispose();return;}
    await checkOwner(page);
    const encoded=/filename\*\s*=\s*UTF-8'[^']*'([^;]+)/i.exec(info.header);
    const plain=/filename\s*=\s*(?:"([^"]+)"|([^;]+))/i.exec(info.header);
    let name=encoded?decodeURIComponent(encoded[1].trim()):plain?.[1]||plain?.[2]?.trim()||info.name||decodeURIComponent(new URL(info.url).pathname.split('/').pop());
    if(!encoded&&expectedName&&name!==expectedName&&name.includes('%')){
      try{if(decodeURIComponent(name)===expectedName)name=expectedName;}catch{}
    }
    return {
      url:()=>info.url,suggestedFilename:()=>name,delete:dispose,
      async *createReadStream(){
        try{
          let total=0;
          for(;;){
            const bytes=await handle.evaluate(async v=>{
              const {value,done}=await v.reader.read();
              if(done)return null;
              if(value.toBase64)return value.toBase64();
              let text='';
              for(let i=0;i<value.length;i+=16384)text+=String.fromCharCode(...value.subarray(i,i+16384));
              return btoa(text);
            });
            if(bytes===null)break;
            const chunk=Buffer.from(bytes,'base64');
            total+=chunk.length;
            if(total>52428800)throw fail('DOCUMENT_TOO_LARGE');
            await checkOwner(page);
            yield chunk;
          }
          await checkOwner(page);
        }finally{await dispose();}
      }
    };
  }catch(e){await dispose();throw e;}
}
async function capture(page,request){
  const file=await directFile(page,request,request.timeout??30000);
  if(!file)throw fail('QUIET_DOWNLOAD_UNAVAILABLE');
  return file;
}
module.exports={enable,capture};
