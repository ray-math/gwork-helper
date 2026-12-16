'use strict';
// The caller holds the same FIFO as the authenticated browser. Nothing here
// clicks a control, reads document contents or modifies the shipped routes.
const fs=require('node:fs');
const path=require('node:path');
const {randomUUID,createHash}=require('node:crypto');
const {getRuntimeStateRoot}=require('./runtime-state.cjs');
const {origin,mainPath}=require('../skills/neis-service-navigation/references/navigation.json');
const same=(a,b)=>Array.isArray(a)&&Array.isArray(b)&&a.length===b.length&&a.every((v,i)=>v===b[i]);
const hash=id=>createHash('sha256').update(String(id)).digest('hex').slice(0,24);
const label=s=>typeof s==='string' && /^[가-힣a-zA-Z0-9 .·ㆍ()/_,~-]{1,60}$/.test(s) &&
  s===s.trim() && /[가-힣]/.test(s) && !/\d{5}|https?:|@/.test(s);
const route=a=>Array.isArray(a)&&a.length>0&&a.length<=6&&a.every(label);

function locationFor({root=path.resolve(__dirname,'..'),now=Date.now(),role='기본'}={}){
  const day=new Date(Number(now)+9*3600000);
  const year=day.getUTCFullYear()-(day.getUTCMonth()<2?1:0);
  if(!Number.isInteger(year)||!label(role))throw Error('NAVIGATION_SCOPE_INVALID');
  const file=path.join(root,'private','profile.json');
  const profile=fs.existsSync(file)?JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,'')):{};
  const owner=hash(JSON.stringify([process.env.USERPROFILE,root,profile.person?.name??profile.profile?.name,
    profile.workplace?.school??profile.profile?.school]));
  return {file:path.join(getRuntimeStateRoot(root),'private','navigation-history.json'),
    scope:{year,role},key:owner+'-'+year+'-'+role,date:day.toISOString().slice(0,10)};
}
// Only a fresh menu inventory or validated field list may repair a truncated
// cache. Never discard the original bytes or replace an unknown schema.
function readHints(file,empty,repair=false){
  let raw;
  try{raw=fs.readFileSync(file);}
  catch(e){if(e.code==='ENOENT')return empty;throw e;}
  try{return JSON.parse(raw.toString('utf8').replace(/^\uFEFF/,''));}
  catch(error){
    if(!repair||!(error instanceof SyntaxError))throw error;
    const backup=file+'.'+createHash('sha256').update(raw).digest('hex').slice(0,24)+'.broken';
    try{fs.writeFileSync(backup,raw,{mode:0o600,flag:'wx'});}
    catch(e){if(e.code!=='EEXIST'||!fs.readFileSync(backup).equals(raw))throw e;}
    return empty;
  }
}
function openHistory(file,repair){
  const doc=readHints(file,{version:1,scopes:{}},repair);
  if(doc?.version!==1||!doc.scopes||typeof doc.scopes!=='object'||Array.isArray(doc.scopes))throw Error('INVALID_HISTORY');
  return doc;
}
function persist(file,doc){
  fs.mkdirSync(path.dirname(file),{recursive:true,mode:0o700});
  const temp=file+'.'+randomUUID()+'.tmp';
  fs.writeFileSync(temp,JSON.stringify(doc),{mode:0o600,flag:'wx'});
  try{fs.renameSync(temp,file);}catch(e){try{fs.unlinkSync(temp);}catch{}throw e;}
}
function missingFor(entries){
  return entries.filter(item=>item.misses>=1 && item.requested).map(item=>
    ({path:item.path,visible:false,required:true,observations:item.misses}));
}
function readNavigation(options={}){
  try{
    const {scope,file,key}=locationFor(options);
    const {entries=[],history=[],surveyed=false}=openHistory(file).scopes[key]||{};
    return {scope,surveyed,entries,history,missingMenus:missingFor(entries)};
  }catch{return {entries:[],history:[],missingMenus:[],error:'NAVIGATION_HISTORY_UNAVAILABLE'};}
}
// A hint is a list of references to observed menus. Never save the request,
// its topic, row selectors, input fields or the contents of the opened screen.
function taskRoute(options,save){
  try{
    const topic=options.topic?.trim();
    if(!topic||topic.length>64)return [];
    const {file,key}=locationFor(options), doc=openHistory(file), state=doc.scopes[key];
    if(!state)return [];
    const id=hash(topic.normalize('NFC')), saved=state.routes?.[id];
    const steps=save?options.steps:saved;
    if(!Array.isArray(steps))return [];
    const entries=state.entries.filter(e=>e.status==='active'&&route(e.path));
    // A renamed item can use its new label. A move to another parent needs verification.
    const ref=e=>hash(JSON.stringify([e.path.slice(0,-1),e.id||e.path.at(-1)]));
    const byRef=new Map(),byName=new Map();
    for(const e of entries){
      const name=e.path.at(-1);
      byName.set(name,byName.has(name)?null:e);
      if(!save){
        const key=ref(e);
        byRef.set(key,byRef.has(key)?null:e);
      }
    }
    const hints=[], record=[];
    for(const step of steps){
      if(save&&(step?.op!=='click'||step.within||step.row))continue;
      const role=step.role??'link';
      if(!['link','menuitem','treeitem','button'].includes(role))continue;
      const suffix=save?step.name.match(/ *[0-5]단계(?: 메뉴항목)?$/)?.[0]??'':step.suffix;
      if(typeof suffix!=='string'||(suffix&&!/^ *[0-5]단계(?: 메뉴항목)?$/.test(suffix)))continue;
      const match=save?byName.get(step.name.slice(0,step.name.length-suffix.length)):byRef.get(step.ref);
      if(!match)continue;
      const menu=match.path.at(-1);
      if(!byName.get(menu))continue;
      const click={op:'click',role,name:menu+suffix};
      try{require('./screen-actions.cjs').validateActions({steps:[click,{...click,role:'link',name:menu}]});}catch{continue;}
      hints.push(click);
      record.push({ref:save?ref(match):step.ref,role,suffix});
    }
    if(!hints.length||hints.length>6)return [];
    if(JSON.stringify(record)===JSON.stringify(saved))return hints;
    if(!save)return [];
    (state.routes??={})[id]=record;
    persist(file,doc);
    return hints;
  }catch{return [];}
}
const rememberRoute=options=>taskRoute(options,true);
const lookupRoute=options=>taskRoute(options,false);
function preferredPath(originalPath,options={}){
  if(!route(originalPath))return originalPath;
  const {entries}=readNavigation(options);
  const saved=entries.filter(e=>e.status==='active'&&e.verified&&route(e.path)&&
    same(e.original,originalPath));
  if(saved.length===1)return saved[0].path;
  const matches=entries.filter(e=>e.status==='active'&&e.verified&&route(e.path)&&
    (same(e.path,originalPath)||e.previous?.some(p=>same(p,originalPath))));
  return matches.length===1?matches[0].path:originalPath;
}

// Only actual navigation items with a level are admitted. Grid links, tab
// contents, favourites, form values and search results are not inventories.
function snapshot({origin,mainPath}){
  if(location.origin!==origin||![mainPath,'/'].includes(location.pathname))return null;
  const shown=n=>n.getClientRects().length>0 && getComputedStyle(n).visibility==='visible';
  if([...document.querySelectorAll('[aria-busy=true],.cl-loadmask.cl-overlay')].some(shown))return null;
  const nodes=document.querySelectorAll('a[data-itemid], [role=treeitem][data-itemid],nav a[aria-level],[role=tree] a[aria-level]');
  const menuLabel=node=>{
    const labels=[node.getAttribute('aria-label'),node.innerText,node.textContent,node.getAttribute('title')].filter(Boolean);
    const text=(labels.find(v=>/\d+단계(?: 메뉴항목)?\s*$/.test(v))||labels[0]||'').trim();
    const depth=text.match(/\s*(\d+)단계(?: 메뉴항목)?$/);
    return {level:depth?Number(depth[1]):Number(node.getAttribute('aria-level'))-1,
      name:text.replace(/\s*\d+단계(?: 메뉴항목)?$/,'').trim()};
  };
  const items=[],stack=[];
  let group;
  for(const node of nodes){
    if(node.closest('table,[role=grid],[role=dialog],[role=listbox],[role=search],article')||!shown(node))continue;
    if(node.closest('[role=tabpanel]')&&!node.closest('nav,[role=navigation],[role=tree]')&&
       !/단계 메뉴항목\s*$/.test(node.getAttribute('aria-label')||node.textContent||''))continue;
    const nav=node.closest('nav,[role=navigation],[role=tree]');
    if(group!==nav){stack.length=0;group=nav;}
    const {level,name}=menuLabel(node);
    if(!name||name.length>60)continue;
    if(Number.isInteger(level)&&level>=0&&level<=5&&level<=stack.length){
      stack.length=level;
      stack.push(name);
    }else{
      // Missing level metadata is common in collapsed trees. Use actual
      // ancestors only, never infer hierarchy from the preceding link.
      stack.length=0;
      if(!nav&&(!node.getAttribute('title')||!/^(?:\d+_)?[A-Z]{3,}\d{3,}$/.test(node.getAttribute('data-itemid'))))continue;
      const lineage=[];
      for(let parent=node.parentElement;parent&&parent!==nav;parent=parent.parentElement){
        if(!parent.matches('li,[role=treeitem]'))continue;
        const link=parent.querySelector(':scope > a[data-itemid],:scope > a[aria-level]');
        if(link&&link!==node&&shown(link))lineage.unshift(menuLabel(link).name);
      }
      if(!lineage.length){
        items.push({path:[name],partial:true,id:node.getAttribute('data-itemid')});
        continue;
      }
      stack.push(...lineage,name);
    }
    items.push({path:[...stack],id:node.getAttribute('data-itemid'),
      total:Number(node.getAttribute('aria-setsize')),pos:Number(node.getAttribute('aria-posinset'))});
  }
  return {items,ready:items.length>0||[...document.querySelectorAll('button,[role=button]')].some(n=>
    shown(n)&&(n.getAttribute('aria-label')||n.innerText||'').trim()==='로그아웃')};
}

async function observeNavigation(page,options={}){
  try{
    const url=new URL(page.url());
    if(url.origin!==origin||![mainPath,'/'].includes(url.pathname))return {error:'OFFICIAL_MAIN_REQUIRED'};
    const view=await page.evaluate(snapshot,{origin,mainPath}) ?? (options.verified?{items:[],ready:false}:null);
    if(!view||(!view.ready&&!options.verified))return {error:'NAVIGATION_UNAVAILABLE'};
    const {file,scope,key,date}=locationFor(options);
    const items=view.items.filter(v=>route(v.path)&&(!v.id||/^[a-z0-9_-]{1,100}$/i.test(v.id)));
    const doc=openHistory(file,options.initial===true&&view.ready&&items.some(item=>!item.partial));
    const state=doc.scopes[key]??={entries:[],history:[]};
    const {entries,history}=state;
    const before=JSON.stringify(state);
    const changes=[];
    const run=hash(options.runId||randomUUID());
    const expected=route(options.expectedPath)?options.expectedPath:null;
    const changed=(type,entry,from)=>{
      const change={type,path:entry.path,...(from?{from}:{})};
      history.push({date,...change});
      changes.push(change);
    };
    const currentIds=new Map(),siblingsByParent=new Map();
    const pathKey=p=>p.join('\n');
    for(const item of items){
      if(item.id){
        item.id=hash(item.id);
        currentIds.set(item.id,(currentIds.get(item.id)||0)+1);
      }
      if(item.partial)continue;
      const parent=pathKey(item.path.slice(0,-1));
      if(!siblingsByParent.has(parent))siblingsByParent.set(parent,[]);
      siblingsByParent.get(parent).push(item);
    }
    const byPath=new Map(entries.map(e=>[pathKey(e.path),e]));
    const byId=new Map();
    for(const e of entries)if(e.id)byId.set(e.id,byId.has(e.id)?null:e);
    const seen=new Set();
    const confirmed=options.verified===true&&expected;
    const matching=confirmed?items.filter(v=>v.path.at(-1)===confirmed.at(-1)):[];
    const upsert=(actual,id,verified=false)=>{
      let entry=byPath.get(pathKey(actual));
      if(!entry&&id){
        const known=byId.get(id);
        if(known&&!seen.has(known)&&currentIds.get(id)===1){
          entry=known;
          const from=entry.path;
          byPath.delete(pathKey(from));
          entry.previous=[...(entry.previous||[]),from].slice(-8);
          entry.path=actual;
          entry.verified=false;
          changed('moved',entry,from);
        }
      }
      if(!entry){
        entry={path:actual,firstSeen:date};
        entries.push(entry);
        changed('added',entry);
      }else if(entry.status && entry.status!=='active')changed('restored',entry);
      if(id)entry.id=id;
      byPath.set(pathKey(actual),entry);
      if(verified){
        entry.verified=true;
        const from=options.originalPath;
        if(route(from)&&from.length>1&&from.at(-1)===actual.at(-1)){
          for(const e of entries)if(e!==entry&&same(e.original,from))delete e.original;
          if(!same(from,actual)&&!same(from,entry.original)){
            entry.original=from;
            if(!entry.previous?.some(p=>same(p,from)))changed('redirected',entry,from);
          }
          const old=byPath.get(pathKey(from));
          if(old&&old!==entry)delete old.requested;
        }
      }
      entry.lastSeen=date;
      entry.status='active';
      entry.misses=0;
      entry.completeMisses=0;
      delete entry.lastMiss;
      seen.add(entry);
    };
    for(const item of items){
      const verified=matching.length===1&&matching[0]===item;
      if(!item.partial)upsert(item.path,item.id,verified);
      else if(verified&&confirmed.length>1)upsert(confirmed,item.id,true);
      else if(!byId.get(item.id))upsert(item.path,item.id,false);
    }
    if(confirmed&&matching.length===0&&confirmed.length>1)upsert(confirmed,null,true);
    function missing(entry,complete){
      if(seen.has(entry)||entry.lastMiss===run)return;
      entry.lastMiss=run;
      entry.misses=(entry.misses||0)+1;
      entry.completeMisses=complete?(entry.completeMisses||0)+1:0;
      const status=entry.misses===1?'unseen':entry.completeMisses>=2?'retired':'unavailable';
      if(entry.status!==status && entry.status!=='retired'){
        entry.status=status;
        changed(status,entry);
      }
    }
    // Never infer removal from a collapsed tree, a page load, a partial list,
    // or an empty keyword result. Require an explicit, fully numbered sibling set.
    for(const entry of entries){
      if(seen.has(entry)||entry.path.length<2)continue;
      const parent=entry.path.slice(0,-1);
      const siblings=siblingsByParent.get(pathKey(parent))||[];
      if(siblings.length && siblings.every(v=>v.total===siblings.length&&Number.isInteger(v.pos)&&v.pos>0&&v.pos<=v.total)
        && new Set(siblings.map(v=>v.pos)).size===siblings.length)missing(entry,true);
      else if(entry.lastMiss!==run)entry.completeMisses=0;
    }
    if(expected&&options.missing&&!confirmed&&view.ready){
      let entry=entries.find(e=>same(e.path,expected));
      if(!entry && !entries.some(e=>seen.has(e)&&e.previous?.some(p=>same(p,expected)))){
        entry={path:expected};
        entries.push(entry);
      }
      if(entry&&!seen.has(entry)){
        entry.requested=true;
        missing(entry,false);
      }
    }
    history.splice(0,Math.max(0,history.length-120));
    if(options.initial && items.length)state.surveyed=true;
    if(JSON.stringify(state)!==before)persist(file,doc);
    return {scope,changes,count:items.length,missingMenus:missingFor(entries.filter(e=>expected&&same(e.path,expected)))};
  }catch{return {error:'NAVIGATION_HISTORY_UNAVAILABLE'};}
}
module.exports={observeNavigation,readNavigation,preferredPath,rememberRoute,lookupRoute,locationFor,persist,readHints};
