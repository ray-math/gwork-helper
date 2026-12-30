'use strict';
const fs=require('node:fs'),path=require('node:path'),{createHash}=require('node:crypto');
const {locationFor,persist}=require('../../scripts/navigation-history.cjs');
const {origins,allowed,dismissHomeNotice}=require('./session.cjs');
const hash=s=>createHash('sha256').update(s).digest('hex').slice(0,24);
const clean=s=>s.normalize('NFC').replace(/\s+/g,'').toLowerCase();

// Persist only a structural hint. Always read the current page, including on a hit.
function memory(origin,topic,root){
  try{
    const {file,key}=locationFor({root});
    const dir=path.join(path.dirname(file),'portal-routes');
    const target=path.join(dir,hash(JSON.stringify([key,origin,clean(topic)]))+'.json');
    let previous;
    try{previous=JSON.parse(fs.readFileSync(target,'utf8'));}catch{}
    return {previous,save(hint){
      try{if(JSON.stringify(previous)!==JSON.stringify(hint))persist(target,hint);return true;}catch{return false;}
    }};
  }catch{return {save:()=>false};}
}

async function run(args){
  const {page,frame,frames,activeFrame,origin,input:{name,value},check,perform,root}=args;
  const inspect={needsInspection:true,scope:'visible'};
  const {previous,save}=memory(origin,(value?'list/':'menu/')+name,root);
  if(!value){
    const result=await require('./menus.cjs').run({...args,input:{op:'menus',contains:[name]}});
    const matches=result.menus.filter(m=>clean(m.path.at(-1))===clean(name));
    if(matches.length!==1||result.truncated)return {...inspect,menus:result.menus.slice(0,8),truncated:result.truncated||result.total>8};
    if(matches[0].requiresCheck){
      if(origin===origins.portal&&frame===page.mainFrame()){
        const link=page.locator('a.menuBtn:visible').filter({hasText:name});
        if(await link.count()===1&&clean(await link.innerText())===clean(name))
          await dismissHomeNotice(page,link,check);
      }
      // Some portal announcements hide the shortcut container from accessibility.
      // Independently verify the visible link without opening the service.
      const visible=origin===origins.portal&&await frame.evaluate(topic=>{
        const links=[...document.querySelectorAll('a.menuBtn')].filter(a=>
          a.innerText.normalize('NFC').replace(/\s+/g,'').toLowerCase()===topic&&
          a.checkVisibility({opacityProperty:true,visibilityProperty:true})&&
          !a.closest('[inert],[hidden],[aria-disabled=true],dialog,[role=dialog]'));
        if(links.length!==1)return false;
        const r=links[0].getBoundingClientRect();
        return links[0].contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
      },clean(name));
      await check();
      if(!visible)return {...inspect,menus:matches,code:'SHORTCUT_OBSCURED'};
      delete matches[0].requiresCheck;
    }
    const route=hash(JSON.stringify(matches[0].path));
    return {scope:'visible',menu:name,...matches[0],reused:previous?.menu===route,saved:save({menu:route})};
  }
  if(origin!==origins.edufine)return inspect;
  // A hidden tab's table may be stale. Require a matching active heading and frame.
  const selected=async f=>{
    const el=await f.frameElement();
    try{return await el.evaluate((node,topic)=>{
      const norm=s=>s.normalize('NFC').replace(/\s+/g,'').toLowerCase();
      // In Nexacro even a hidden child may have a rendered heading.
      // Check the container of this actual iframe, never a sibling's title.
      const owner=node.closest('.ChildFrame');
      if(owner)return norm(owner.innerText.trim().split('\n')[0])===topic;
      if(document.querySelector('.ChildFrame'))return false;
      const headings=[...document.querySelectorAll('[role=heading],h1,h2,h3,[role=tab][aria-selected=true]')]
        .filter(el=>el.getClientRects().length&&el.checkVisibility({visibilityProperty:true}));
      return headings.length===1&&norm(headings[0].innerText)===topic;
    },clean(name));}finally{await el.dispose();}
  };
  const usable=async f=>f&&f!==frame&&allowed(f,origin)&&await activeFrame(page,f)&&await selected(f)&&
    await f.locator('th:visible,[role=columnheader]:visible,thead td:visible').filter({hasText:/^\s*제목\s*$/}).count()>0&&
    !await f.locator('input[type=password]:visible,[aria-busy=true]:visible').count();
  let index=previous?.index,f=Number.isInteger(index)?frames[index]:null;
  const route=f=>hash(new URL(f.url()).pathname);
  const reused=!!f&&previous.route===route(f)&&await usable(f);
  if(!reused){
    const active=await Promise.all(frames.map(usable));
    if(active.filter(Boolean).length!==1)return {...inspect,code:'LIST_NOT_UNIQUE'};
    index=active.indexOf(true);f=frames[index];
  }
  const before=f.url();
  await check();
  const rows=await perform({...args,frame:f,input:{op:'rows',value}});
  await check();
  if(f.url()!==before||!await selected(f)||!await activeFrame(page,f))return {...inspect,code:'DOCUMENT_REFRESH_UNVERIFIED'};
  return {scope:'visible',menu:name,active:true,...rows,reused,saved:save({index,route:route(f)})};
}
module.exports={run};
