'use strict';
const {origins,allowed}=require('./session.cjs');
const fail=safeCode=>{throw Object.assign(Error(safeCode),{safeCode});};

function validate(input){
  if(input?.op!=='menus'||Object.keys(input).some(k=>!['op','page','frame','contains'].includes(k)))return false;
  if([input.page,input.frame].some(n=>n!==undefined&&(!Number.isSafeInteger(n)||n<0)))return false;
  const words=input.contains;
  return words===undefined||Array.isArray(words)&&words.length>0&&words.length<=8&&
    words.every(s=>typeof s==='string'&&s.trim()===s&&s.length>0&&s.length<=64&&!/[\x00-\x1f]/.test(s));
}

// This function executes in the selected document. Return only menu captions,
// never document rows, navigation URLs, text fields or arbitrary page text.
function scan({origin,contains}){
  if(location.origin!==origin)return null;
  const nav='nav,[role=navigation],[role=tree],[role=menu],[role=menubar]';
  const item='a,button,[role=menuitem],[role=treeitem]';
  const omit='[hidden],[inert],[aria-hidden=true],[aria-disabled=true],:disabled,[data-neis-control],form,table,[role=row],[role=grid],dialog,[role=dialog],[role=tab],[role=tablist],.btn_MDI_Tab,[contenteditable=true],.user-info,.profile,.account';
  const visible=n=>n?.getClientRects().length&&n.checkVisibility({visibilityProperty:true,opacityProperty:true});
  const normalize=s=>s.normalize('NFC').replace(/\s+/g,'').toLowerCase();
  const terms=contains.map(normalize);
  const found=new Map();
  function record(path,expanded){
    if(!path.length||path.length>8||path.some(s=>!s||s.length>55||/[@<>:\n\r]|\d{4}|개인정보|비밀번호|인증번호|로그아웃|님$/.test(s)))return;
    if(terms.length&&!path.some(s=>terms.some(t=>normalize(s).includes(t))))return;
    const key=JSON.stringify(path);
    if(!found.has(key))found.set(key,expanded===undefined?{path}:{path,expanded});
    else if(found.get(key).expanded!==expanded)delete found.get(key).expanded;
  }
  const named=new Map();
  for(const n of document.querySelectorAll(item)){
    if(n.matches('a.menuBtn')&&window===window.top&&location.origin==='https://gwe.eduptl.kr'){
      // A service shortcut can be rendered underneath an announcement.
      // Treat it as a candidate only, never infer permission or click it here.
      if(visible(n)&&!n.matches('[aria-hidden=true]')&&!n.closest(omit.replace('[aria-hidden=true],',''))){
        const path=[n.innerText.trim().replace(/\s+/g,' ')];
        record(path);
        const entry=found.get(JSON.stringify(path));
        if(entry&&n.closest('[aria-hidden=true]'))entry.requiresCheck=true;
      }
      continue;
    }
    if(!n.closest(nav)&&!n.matches('a.menuBtn'))continue;
    if(!visible(n)||n.closest(omit)||n.closest('[aria-expanded=false] :is([role=group],[role=menu],ul)'))continue;
    const sub=n.querySelector(':scope > ul,:scope > [role=menu],:scope > [role=group]');
    const caption=n.getAttribute('aria-label')||(!sub?n.innerText:[...n.childNodes].filter(x=>x!==sub)
      .map(x=>x.nodeType===3?x.textContent:visible(x)?x.innerText:'').join(' '));
    const label=caption?.trim().replace(/[ \t]+/g,' ');
    if(!label)continue;
    const tree=n.closest('li,[role=treeitem],[role=menuitem]')||n;
    const parent=tree.parentElement?.closest('li,[role=treeitem],[role=menuitem]');
    const path=[...(named.get(parent)||[]),label];
    named.set(tree,path);
    const aria=n.getAttribute('aria-expanded')??tree.getAttribute('aria-expanded');
    const group=sub||tree.querySelector(':scope > ul,:scope > [role=menu],:scope > [role=group]');
    record(path,aria==='true'||aria==='false'?aria==='true':group?!!visible(group):undefined);
  }
  // Flattened Nexacro rows do not in general identify their parent. In
  // particular a hidden Expand glyph can persist when a branch is open.
  if(window===window.top&&location.pathname.endsWith('/main.do')){
    for(const tree of document.querySelectorAll('.GridCellControl.cell > .CellTreeItemControl.celltreeitem')){
      const label=tree.querySelector(':scope > .nexasimplecontainer > .StaticControl.treeitemtext');
      if(!visible(label)||tree.closest(omit))continue;
      const text=label.innerText.trim();
      if(tree.getAttribute('aria-label')?.trim()!==text)continue;
      const glyph=tree.querySelector(':scope > .nexasimplecontainer > .TreeItemIconControl.treeitembutton > .nexacontentsbox');
      const marker=visible(glyph)&&getComputedStyle(glyph).backgroundImage.match(/\/btn_GRD_Tree(Expand|Collapse)\./)?.[1];
      record([text],marker?marker==='Collapse':undefined);
    }
  }
  return {scope:'visible',menus:[...found.values()].slice(0,80),total:found.size,truncated:found.size>80};
}

async function run({page,frame,origin,input,check}){
  if(!validate(input))fail('PORTAL_INPUT_INVALID');
  await check();
  if(!Object.values(origins).includes(origin)||!allowed(page,origin)||!allowed(frame,origin))fail('PORTAL_UNAVAILABLE');
  if(frame!==page.mainFrame()){
    const element=await frame.frameElement();
    try{if(!await element.isVisible())fail('DOCUMENT_TAB_INACTIVE');}finally{await element.dispose();}
  }
  const result=await frame.evaluate(scan,{origin,contains:input.contains||[]});
  await check();
  if(!result||!allowed(frame,origin))fail('PORTAL_UNAVAILABLE');
  return result;
}
module.exports={validate,run};
