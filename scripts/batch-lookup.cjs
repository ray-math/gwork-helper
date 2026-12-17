'use strict';
const {lookupRoute}=require('./navigation-history.cjs');
const {loadForm,isRead}=require('./form-memory.cjs');

// Each slot belongs to this chat. Never adopt its interactive task, or
// dispatch any part of an unlearned menu as a speculative browser action.
async function batchLookup(topics,call,{taskInput,lookup,root}){
  if(!Array.isArray(topics)||topics.length<2||topics.length>3||
    topics.some(s=>typeof s!=='string'||!s.trim()||s!==s.trim()||s.length>64||/[\x00-\x1f]/.test(s))||
    new Set(topics.map(s=>s.normalize('NFKC').replace(/\s/g,'').toLowerCase())).size!==topics.length)
    return {ok:false,code:'BATCH_TOPICS_INVALID'};
  const routes=new Set();
  const results=await Promise.all(topics.map((topic,i)=>
    slotLookup(topic,'-b'+i,call,{taskInput,lookup,root},routes)));
  return {ok:results.every(r=>!r.code),results};
}

async function slotLookup(topic,suffix,call,{taskInput,lookup,root},routes=new Set()){
  const route=lookupRoute({root,topic});
  const reads=loadForm({root,topic}).filter(isRead);
  if(!route.length||!reads.length||reads.length>12)return {topic,code:'LOOKUP_NOT_LEARNED'};
  const key=route.map(s=>s.name.replace(/ *[0-5]단계(?: 메뉴항목)?$/,'')).join('/');
  if(routes.has(key))return {topic,code:'DUPLICATE_ROUTE'};
  routes.add(key);
  const id=taskInput('start',topic).id+suffix;
  let owned=false;
  try{
    const result=await lookup([topic],async data=>{
      if(data.action==='finish')owned=false; // never replay a lost finish
      const reply=await call({...data,id,...(data.action==='finish'?{verified:false}:{})});
      if(data.action==='start'&&reply.ok){
        if(reply.reused)return {ok:false,code:'TASK_ACTIVE'};
        owned=true;
        if(JSON.stringify(reply.route)!==JSON.stringify(route))return {ok:false,code:'ROUTE_CHANGED'};
      }
      return reply;
    },root);
    if(result.state==='paused')return {topic,code:'MANUAL_CONTROL'};
    if(!result.ok||result.needsInspection||!result.values?.length||result.values.some(v=>v==null||v===''))return {topic,code:result.code||'NEEDS_INSPECTION'};
    return {topic,names:result.names,values:result.values};
  }catch(e){return {topic,code:e.safeCode||'LOOKUP_UNAVAILABLE'};}
  finally{
    if(owned)await call({id,action:'finish',verified:false}).catch(()=>{});
  }
}
// A chat has one interactive tab. Only an unlearned slot is guaranteed
// not to have dispatched anything. Preserve every other result.
async function continueLookup(group,single){
  const entries=group.results??[group.neis];
  const item=entries.find(x=>x?.code==='LOOKUP_NOT_LEARNED');
  if(!item)return group;
  let result;
  try{result=await single(item.topic);}
  catch(e){result={ok:false,code:e.safeCode||'LOOKUP_UNAVAILABLE'};}
  if(result.state==='paused'||result.code==='MANUAL_CONTROL'){
    item.code='MANUAL_CONTROL';
  }else if(result.needsInspection&&result.id){
    Object.assign(item,{code:'NEEDS_INSPECTION',needsInspection:true,id:result.id,
      ...(result.route?.length?{route:result.route}:{}),...(result.opened?{opened:true}:{}),
      ...(result.controls?{controls:result.controls}:{})});
  }else if(result.ok&&!result.needsInspection&&result.values?.length){
    delete item.code;
    Object.assign(item,{names:result.names,values:result.values});
  }else item.code=result.code||'NEEDS_INSPECTION';
  group.ok=!entries.some(x=>x?.code)&&!group.portal?.code&&!group.edufine?.code;
  return group;
}
module.exports={batchLookup,slotLookup,continueLookup};
