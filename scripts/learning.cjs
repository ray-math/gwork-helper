'use strict';
// The caller supplies evidence of a successful read. Hints are advisory data only.
const fs=require('node:fs'),path=require('node:path');
const {createHash}=require('node:crypto');
const {locationFor,persist,readHints}=require('./navigation-history.cjs');
const prefs={format:['odt','pdf'],attachments:['yes','no'],report:['brief','detail']};
const topics='neis leave travel overtime approval portal documents budget message hanword setup'.split(' ');
const steps='status map lookup batch inspect rows reportText menus findDocuments preview search'.split(' ');
const recovery={route:'map',field:'inspect',timeout:'status',memory:'status',connection:'status',permission:'menus',other:null};
const validSteps=a=>Array.isArray(a)&&a.length>0&&a.length<=8&&a.every(s=>steps.includes(s));
const count=n=>Number.isSafeInteger(n)&&n>0?n:0;
const outcomes=['complete','inspect','failed'];
const allowed=(obj,key)=>typeof key==='string'&&Object.hasOwn(obj,key);
function clean(raw){
  // Reconstruct from the allowlist, even if local files have been edited.
  const state={preferences:{},tasks:{}};
  for(const [k,values] of Object.entries(prefs))
    if(values.includes(raw?.preferences?.[k]))state.preferences[k]=raw.preferences[k];
  for(const topic of topics){
    const t=raw?.tasks?.[topic];
    if(!t)continue;
    const task=state.tasks[topic]={verified:count(t.verified),issues:{}};
    if(t.lookups)task.lookups=Object.fromEntries([...outcomes,'totalMs'].map(k=>[k,count(t.lookups[k])]));
    if(validSteps(t.steps))task.steps=t.steps;
    if(allowed(recovery,t.last))task.last=t.last;
    for(const k of Object.keys(recovery))if(count(t.issues?.[k]))task.issues[k]=t.issues[k];
  }
  return state;
}
function learning(args,options={}){
  const [op,k,v]=args;
  const topic=topics.includes(k);
  if(!((op==='recall'&&(args.length===1||args.length===2&&topic))||
       (op==='stats'&&args.length===1)||
       (op==='sample'&&topic&&outcomes.includes(v)&&Number.isSafeInteger(options.ms)&&options.ms>=0)||
       (op==='forget'&&args.length===2&&(topic||allowed(prefs,k)||k==='all'))||
       (args.length===3&&(
         op==='remember'&&allowed(prefs,k)&&prefs[k].includes(v)||
         op==='verified'&&topic&&typeof v==='string'&&validSteps(v.split(','))||
         op==='issue'&&topic&&allowed(recovery,v)
       ))))return {ok:false,code:'LEARNING_INPUT_INVALID'};
  let lock;
  try{
    const {file,key}=locationFor(options);
    const dir=path.join(path.dirname(file),'learning');
    const target=path.join(dir,createHash('sha256').update(key).digest('hex')+'.json');
    if(!['recall','stats'].includes(op)){
      fs.mkdirSync(dir,{recursive:true,mode:0o700});
      const flag=target+'.lock';
      for(let i=0;;i++){
        try{fs.writeFileSync(flag,'',{flag:'wx'});lock=flag;break;}
        catch(e){
          if(e.code!=='EEXIST'||op==='sample'||i===20)throw e;
          Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,10);
        }
      }
    }
    if(op==='forget'&&k==='all'){
      fs.rmSync(target,{force:true});
      return {ok:true};
    }
    const raw=readHints(target,{},op==='verified'||op==='remember');
    if(!raw||typeof raw!=='object'||Array.isArray(raw)||raw.version!==undefined&&raw.version!==1)
      return {ok:false,code:'LEARNING_VERSION_UNKNOWN'};
    const state=clean(raw),{preferences,tasks}=state;
    if(op==='recall'){
      const task=tasks[k];
      return {ok:true,preferences,steps:task?.steps,recheck:recovery[task?.last]||undefined};
    }
    if(op==='stats')return {ok:true,tasks:Object.fromEntries(Object.entries(tasks).map(
      ([name,{verified,issues,lookups}])=>[name,{verified,issues,...(lookups?{lookups}:{})}]))};
    if(op==='remember')preferences[k]=v;
    else if(op==='forget')delete (topic?tasks:preferences)[k];
    else {
      const task=tasks[k]??={verified:0,issues:{}};
      if(op==='sample'){
        const counters=task.lookups??={complete:0,inspect:0,failed:0,totalMs:0};
        counters[v]++;
        counters.totalMs+=options.ms;
      }else if(op==='verified'){
        task.steps=v.split(',');
        task.verified++;
        delete task.last;
      }else{
        task.issues[v]=count(task.issues[v])+1;
        task.last=v;
        if(['route','field','permission'].includes(v))delete task.steps;
      }
    }
    persist(target,{version:1,...state});
    return {ok:true};
  }catch(e){return {ok:false,code:e.code==='EEXIST'?'LEARNING_BUSY':'LEARNING_UNAVAILABLE'};}
  finally{if(lock)try{fs.unlinkSync(lock);}catch{}}
}
if(require.main===module){
  const result=learning(process.argv.slice(2));
  console.log(JSON.stringify(result));
  if(!result.ok)process.exitCode=1;
}
// Store aggregate command outcomes only. Never record arguments, dates, or returned values.
function recordLookup(flag,result,elapsed,options={}){
  const area=flag==='--portal'?'portal':flag==='--edufine'?'documents':'neis';
  const outcome=result?.needsInspection?'inspect':result?.ok?'complete':'failed';
  return learning(['sample',area,outcome],{...options,ms:Math.round(elapsed)});
}
module.exports={learning,recordLookup};
