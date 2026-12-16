'use strict';
const topics=require('../skills/neis-service-navigation/references/common.json');
const catalog=topics;
const key=s=>s.normalize('NFC').replace(/\s+/g,'').toLowerCase();

// Aliases name a menu only. Never infer form values or replay a modification.
function commonHints(topic){
  if(typeof topic!=='string'||topic.length>64)return;
  const name=key(topic);
  const item=catalog.find(t=>[t.menu.at(-1),...t.aliases].some(s=>key(s)===name));
  if(item)return {service:item.service,menu:[...item.menu],terms:[...item.terms]};
}
// Match real paths separately from the supplied candidate. Never return
// the raw menu inventory, historical identifiers or inactive entries.
function findTopic(topic,inventory){
  if(typeof topic!=='string'||topic.length>64||!topic.trim())throw Object.assign(new Error(),{safeCode:'INVALID_TOPIC'});
  const common=commonHints(topic);
  const term=key(topic);
  const paths=inventory.entries.filter(e=>e.status==='active'&&Array.isArray(e.path)&&
    (key(e.path.join(' ')).includes(term)||(common?.service==='neis'&&e.path.at(-1)===common.menu.at(-1))))
    .map(e=>e.path);
  return {paths:paths.slice(0,10),...(common?{commonHints:common}:{}),
    ...(paths.length>10?{more:paths.length-10}:{}),...(inventory.error?{error:inventory.error}:{})};
}
function menuName(topic){
  const hint=commonHints(topic);
  return hint?.service==='neis'?hint.menu.at(-1):topic;
}
module.exports={commonHints,findTopic,menuName};
