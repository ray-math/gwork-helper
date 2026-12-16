'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {getRuntimeStateRoot}=require('./runtime-state.cjs');
function getSessionQuarantinePath(root,transport){
 if(transport!=='independent-headless')throw Object.assign(new Error('UNSUPPORTED_TRANSPORT'),{code:'UNSUPPORTED_TRANSPORT'});
 return path.join(getRuntimeStateRoot(root),'private','headless-session-quarantine.json');
}
function recordSessionQuarantine(root,transport){
 const marker=getSessionQuarantinePath(root,transport),directory=path.dirname(marker);
 fs.mkdirSync(directory,{recursive:true});
 const record=JSON.stringify({code:'SESSION_CANCELLATION_UNCONFIRMED',recordedAt:new Date().toISOString()});
 try{fs.writeFileSync(marker,record,{flag:'wx'});}catch(e){if(e.code!=='EEXIST')throw e;}
 try{fs.writeFileSync(path.join(directory,'headless-session-failure.'+crypto.randomUUID()+'.json'),record,{flag:'wx'});}catch{}
}
module.exports={getSessionQuarantinePath,recordSessionQuarantine};
