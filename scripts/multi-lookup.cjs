'use strict';
const {slotLookup}=require('./batch-lookup.cjs');
const valid=(s,n)=>typeof s==='string'&&s.trim()===s&&!!s&&s.length<=n&&!s.startsWith('--')&&!/[\x00-\x1f]/.test(s);
async function multiLookup(args,{call,taskInput,lookup,root}){
  if(!Array.isArray(args)||![3,4].includes(args.length)||!valid(args[0],64)||
    !['--portal','--edufine'].includes(args[1])||!valid(args[2],55)||
    (args.length===4&&(args[1]!=='--edufine'||!valid(args[3],200))))
    return {ok:false,code:'MULTI_ARGUMENTS_INVALID'};
  const [topic,flag,name,value]=args,service=flag.slice(2);
  const neis=()=>slotLookup(topic,'-mix',data=>call('tab',data),{taskInput,lookup,root});
  async function portal(){
    const r=await call(service,{op:'lookup',name,...(value?{value}:{})});
    if(!r.ok||r.needsInspection||r.menu!==name||r.scope!=='visible'||
       (value?(!r.active||!Array.isArray(r.items)):!r.path?.length))
      return {menu:name,code:r.code||'NEEDS_INSPECTION'};
    const {menu,scope,path,active,items,total,truncated,nextOffset}=r;
    return value?{menu,scope,active,items,total,truncated,nextOffset}:{menu,scope,path};
  }
  const attempt=fn=>fn().catch(e=>({code:e?.safeCode||'LOOKUP_UNAVAILABLE'}));
  const [n,p]=await Promise.all([attempt(neis),attempt(portal)]);
  return {ok:!n.code&&!p.code,neis:n,[service]:p};
}
module.exports={multiLookup};
