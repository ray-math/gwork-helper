'use strict';
const fail=safeCode=>{throw Object.assign(new Error(safeCode),{safeCode});};
const url='https://gwe.neis.go.kr/thirdparty/crownix/crownixhtml.jsp';
const compact=s=>s.normalize('NFC').replace(/[\s\u200b\ufeff]/g,'');

// Read only painted text on the current report page. Do not infer a blank
// result from an empty DOM, a bitmap, viewer controls or an unloaded page.
function rendered(target){
  if(location.origin+location.pathname!==target)return {error:'REPORT_TARGET_INVALID'};
  const shown=el=>el.checkVisibility({opacityProperty:true,visibilityProperty:true})&&
    !el.closest('[hidden],[aria-hidden=true]')&&el.getClientRects().length;
  const visible=selector=>[...document.querySelectorAll(selector)].filter(shown);
  if(document.readyState!=='complete'||document.fonts.status==='loading'||
    visible('[aria-busy=true],[role=progressbar],progress,.cl-loadmask,.loading').length)
    return {error:'REPORT_INCOMPLETE'};
  const canvases=visible('canvas');
  if(canvases.length===1&&!visible('iframe,object,embed').length){
    const c=canvases[0],current=visible('input[title="현재 페이지"]');
    if(current.length!==1||current[0].value!=='1'||!/^\s*\/\s*1\b/.test(document.body.innerText)||
      c.width<100||c.height<100||c.width*c.height>4000000)return {error:'REPORT_INCOMPLETE'};
    const scale=Math.min(2,Math.floor(3800/Math.max(c.width,c.height)));
    if(!scale)return {error:'REPORT_INCOMPLETE'};
    const copy=document.createElement('canvas');
    copy.width=c.width*scale;copy.height=c.height*scale;
    const ctx=copy.getContext('2d',{alpha:false});
    ctx.fillStyle='#fff';ctx.fillRect(0,0,copy.width,copy.height);
    ctx.drawImage(c,0,0,copy.width,copy.height);
    try{return {png:copy.toDataURL('image/png').split(',')[1]};}
    catch{return {error:'REPORT_UNREADABLE'};}
  }
  const pages=visible('[data-page-number],.report-page,[role=document]')
    .filter(el=>!el.querySelector('[data-page-number],.report-page'));
  if(pages.length>1||visible('iframe,object,embed,canvas').length||
    visible('[data-page-count]').some(el=>el.dataset.pageCount!=='1')||
    visible('[data-page-number]').some(el=>el.dataset.pageNumber!=='1'))
    return {error:'REPORT_INCOMPLETE'};
  const root=pages[0]||document.body;
  const walker=document.createTreeWalker(root,NodeFilter.SHOW_TEXT);
  const chunks=[];
  let size=0,count=0;
  for(let node;node=walker.nextNode();){
    if(++count>8000)return {error:'REPORT_INCOMPLETE'};
    const el=node.parentElement;
    if(!el||el.closest('script,style,button,select,textarea,form,[role=button],[role=toolbar],[contenteditable],svg title,svg desc,defs')||!shown(el))continue;
    const text=node.data.trim();
    if(!text)continue;
    if((size+=text.length)>12000)return {error:'REPORT_INCOMPLETE'};
    chunks.push(text);
  }
  const pager=visible('[role=toolbar],.pagination,[aria-label*=페이지]').map(el=>el.innerText||'').join(' ');
  const text=chunks.join('\n');
  if(/\/\s*(?!1\b)\d+/.test(pager)||visible('[role=toolbar] [aria-valuemax],.pagination [aria-valuemax]').some(n=>Number(n.getAttribute('aria-valuemax'))>1)||
    [...(pager+'\n'+text).matchAll(/(?:^|\s)(\d+)\s*\/\s*(\d+)(?=\s|$)/g)].some(m=>m[1]!=='1'||m[2]!=='1')||
    /(?:로드|조회|처리|준비)\s*중|loading|불러오는\s*중/i.test(text))return {error:'REPORT_INCOMPLETE'};
  const rows=[...root.querySelectorAll('tbody tr,[role=row]')].filter(shown)
    .filter(el=>el.querySelector('td,[role=cell],[role=gridcell]'));
  return {text,conflict:rows.some(el=>!/^(조회된데이터가없습니다\.?)?$/.test(el.innerText.replace(/\s/g,'')))};
}

async function readReport(frame,{beforeStep,expected}={}){
  if(!Array.isArray(expected)||expected.length<1||expected.length>8||
    !expected.every(s=>typeof s==='string'&&s.length<=100&&compact(s)))fail('REPORT_TARGET_INVALID');
  const deadline=Date.now()+2600;
  let previous,since,error='REPORT_UNREADABLE';
  do{
    await beforeStep?.();
    if(!frame||frame.url().split(/[?#]/)[0]!==url)fail('REPORT_TARGET_INVALID');
    const view=await frame.evaluate(rendered,url);
    if(view.error==='REPORT_TARGET_INVALID')fail(view.error);
    if(view.png){
      // Never export the canvas or OCR text to the chat. A single-page
      // empty result needs its own exact header and an explicit result line.
      const text=await require('../../scripts/report-ocr.cjs').recognize(view.png);
      await beforeStep?.();
      if((await frame.evaluate(rendered,url)).png!==view.png)fail('REPORT_CHANGED');
      return verifyCanvas(text,expected);
    }
    const text=compact(view.text||'');
    const marker='조회된데이터가없습니다';
    const parts=text.split(marker),header=parts[0].slice(0,500);
    const terms=expected.map(compact);
    const matches=terms.every(term=>{
      const index=header.indexOf(term);
      return index>=0&&!(/^\d/.test(term)&&/\d/.test(header[index-1]))&&
        !(/\d$/.test(term)&&/\d/.test(header[index+term.length]));
    });
    const empty=parts.length>1;
    const ambiguous=empty?(view.conflict||parts.length!==2||!/^\.?(?:1\/1)?$/.test(parts[1])):
      !terms.reduce((body,term)=>body.replace(term,''),text);
    error=view.error||(!text?'REPORT_UNREADABLE':!matches?'REPORT_HEADER_UNVERIFIED':
      ambiguous?'REPORT_INCOMPLETE':null);
    if(error||view.text!==previous){since=Date.now();previous=error?undefined:view.text;}
    else if(Date.now()-since>=200){
      await beforeStep?.();
      if(frame.url().split(/[?#]/)[0]!==url)fail('REPORT_TARGET_INVALID');
      return {source:'screen',verified:true,empty,...(empty?{}:{text:view.text.slice(0,1500),truncated:view.text.length>1500})};
    }
    await new Promise(resolve=>setTimeout(resolve,85));
  }while(Date.now()<deadline);
  fail(error||'REPORT_INCOMPLETE');
}
function verifyCanvas(text,expected){
  const lines=text.split(/\r?\n/).map(compact).filter(Boolean);
  const marker=/^조회된데이터가없습니다[.]?$/;
  const at=lines.findIndex(s=>marker.test(s));
  if(at<1||lines.filter(s=>marker.test(s)).length!==1)fail('REPORT_OCR_UNCONFIRMED');
  const header=lines.slice(0,Math.min(at,10));
  // Do not match adjacent values, e.g. grade 1 inside grade 11.
  if(new Set(expected.map(compact)).size<2||!expected.every(x=>header.some(s=>{
    const term=compact(x),i=s.indexOf(term);
    if(i<0||(/^\d/.test(term)&&/\d/.test(s[i-1])))return false;
    if(/학년$/.test(term))return s[i+term.length]!=='도';
    if(/학년도$|학기$/.test(term))return true;
    if(/^\d{4}$/.test(term))
      return !/\d/.test(s[i+term.length]);
    return s===term||s.startsWith(term+'(');
  })))fail('REPORT_HEADER_UNVERIFIED');
  const tail=lines.slice(at+1);
  if(tail.length&&(!/^\d{4}\.\d{1,2}\.\d{1,2}\.?$/.test(tail[0])||tail.length>5))
    fail('REPORT_INCOMPLETE');
  if(lines.slice(0,at).some(s=>/^\d+$/.test(s)))fail('REPORT_INCOMPLETE');
  return {source:'local-ocr',verified:true,empty:true};
}
module.exports={readReport,verifyCanvas};
