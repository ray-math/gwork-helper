'use strict';
// Only the local session host sees the certificate. Never return its inputs.
async function verify(run,wait=ms=>new Promise(resolve=>setTimeout(resolve,ms))){
  const safe=code=>({ok:false,code:/^[A-Z_]{2,64}$/.test(code||'')?code:'CHECK_FAILED'});
  const call=async command=>{
    try{return await run([command]);}
    catch(e){return safe(e.safeCode||e.code);}
  };
  const login=await call('connect');
  if(!login.ok&&login.code!=='SESSION_STARTING')return safe(login.code);
  // status checks the authenticated main page without opening an application tab.
  for(let i=0;i<4;i++){
    const current=await call('status');
    if(current.ok&&current.connected){
      if(current.portalOnly)return safe('PORTAL_ONLY');
      if(current.mainClosed)return safe('SESSION_NOT_READY');
      if(current.neis==='expired')return safe('NEIS_SESSION_EXPIRED');
      if(current.neis==='expiryPrompt')return safe('NEIS_EXTENSION_REQUIRED');
      if(current.ready===false)return safe(current.state==='paused'?'MANUAL_CONTROL':'SESSION_NOT_READY');
      return {ok:true,connected:true,reused:!!login.reused};
    }
    if(!['SESSION_NOT_READY','SESSION_STARTING','SESSION_CONNECTION_LOST'].includes(current.code))
      return safe(current.code||'SESSION_UNAVAILABLE');
    if(i<3)await wait(400*(i+1));
  }
  return safe('SESSION_NOT_READY');
}
if(require.main===module){
  delete process.env.DEBUG;
  delete process.env.PWDEBUG;
  verify(require('./headless-neis.cjs').cli).then(result=>{
    console.log(JSON.stringify(result));
    if(!result.ok)process.exitCode=3;
  });
}
module.exports={verify};
