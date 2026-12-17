'use strict';
const {fork}=require('node:child_process');

// The caller owns only the initial handshake. The dedicated host owns Edge,
// the authenticated local pipe and the queue lease until the last dedicated page closes.
async function launch(command='show-main'){
  // Only a failed OS spawn is safe to retry. Once a host exists it may have
  // submitted a certificate, even if the startup reply never reaches us.
  for(let attempt=0;;attempt++){
    try{return await launchOnce(command);}
    catch(error){
      if(!['ENOMEM','EAGAIN'].includes(error.code))throw error;
      if(attempt)return {ok:false,code:error.code==='ENOMEM'?'HOST_MEMORY_UNAVAILABLE':'HOST_RESOURCES_UNAVAILABLE'};
      await new Promise(resolve=>setTimeout(resolve,300));
    }
  }
}
function launchOnce(command){
  return new Promise((resolve,reject)=>{
    const env={...process.env};
    for(const key of ['DEBUG','PWDEBUG','NODE_DEBUG','NODE_DEBUG_NATIVE','SSLKEYLOGFILE'])delete env[key];
    const child=fork(__filename,[command],{
      env,detached:true,windowsHide:true,execArgv:[],stdio:['ignore','ignore','ignore','ipc']
    });
    const timer=setTimeout(()=>finish({ok:false,code:'SESSION_STARTING'}),60000);
    let done=false;
    function finish(reply){
      if(done)return;
      done=true;
      clearTimeout(timer);
      if(child.connected)child.disconnect();
      child.unref();
      resolve(reply);
    }
    const failed=()=>finish({ok:false,code:'SESSION_HOST_UNAVAILABLE'});
    child.once('message',finish);
    child.once('error',error=>{
      if(done)return;
      if(child.pid||!['ENOMEM','EAGAIN'].includes(error.code))return failed();
      done=true;
      clearTimeout(timer);
      child.unref();
      reject(error);
    });
    child.once('exit',failed);
  });
}

if(require.main===module&&process.send){
  let reported=false;
  function report(result){
    if(reported||!process.connected)return;
    reported=true;
    // A disconnected launcher must not interrupt an already running login.
    process.send(result,()=>{if(process.connected)process.disconnect();});
  }
  require('./headless-neis.cjs').cli([['show-portal','connect'].includes(process.argv[2])?process.argv[2]:'show-main'],report).then(report,error=>{
    report({ok:false,code:error.safeCode||(/^[A-Z_]+$/.test(error.code||'')?error.code:'SESSION_UNAVAILABLE')});
    process.exitCode=1;
  });
}
module.exports={launch};
