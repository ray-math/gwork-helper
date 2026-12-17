'use strict';
const {execFile,spawn}=require('node:child_process');
const path=require('node:path');
const fail=safeCode=>{throw Object.assign(new Error(safeCode),{safeCode});};
async function viewer(title){
  const code=`
    [Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
    $exe=Join-Path \${env:ProgramFiles(x86)} 'kedu\\WXSClient.exe'
    $apps=@(Get-Process WXSClient -ErrorAction SilentlyContinue | Where-Object {$_.Path -eq $exe})
    $same=@($apps | Where-Object {$_.MainWindowTitle -ceq $env:NEIS_DOC_TITLE})
    $starts=@($same | ForEach-Object {([DateTimeOffset]$_.StartTime).ToUnixTimeSeconds()})
    $windows=@($same | ForEach-Object {@{pid=$_.Id;hwnd="$($_.MainWindowHandle)";ticks="$($_.StartTime.Ticks)"}})
    @{ids=@($apps.Id | Where-Object {$_});windows=$windows;starts=$starts;desktop=[Environment]::GetFolderPath('DesktopDirectory');folder=(Join-Path $env:TEMP 'handytmp')} | ConvertTo-Json -Compress
`;
  const {stdout}=await require('node:util').promisify(execFile)('powershell.exe',
    ['-NoProfile','-NonInteractive','-Command',code],
    {windowsHide:true,timeout:6000,env:{...process.env,NEIS_DOC_TITLE:title}});
  const state=JSON.parse(stdout.replace(/^\uFEFF/,''));
  if(state.starts.length>1)fail('WXS_AMBIGUOUS');
  return state;
}
// Cover the delay between a protocol click, browser consent, and the native window.
const pending=new Map();
async function confirmClose(before,title){
  if(!before.ids?.length)return;
  const pid=before.windows?.[0]?.pid;
  const args=pid?['-EditorId',String(pid)]:['-ExcludeIds',before.ids.join(','),'-WaitMs','3000'];
  const {stdout}=await require('node:util').promisify(execFile)('powershell.exe',
    ['-NoProfile','-NonInteractive','-File',path.join(__dirname,'wxs-close.ps1'),...args],
    {windowsHide:true,timeout:8000,env:{...process.env,NEIS_DOC_TITLE:title}});
  if(stdout.includes('WXS_CLOSE_FAILED'))fail('WXS_CLOSE_FAILED');
}
async function openOnce(title,click,check,draft=false){
  const before=await module.exports.viewer(title);
  await check();
  if(before.starts.length){
    pending.delete(title);
    if(draft&&before.ids.length>1)await module.exports.confirmClose(before,title);
    return {reused:true,before};
  }
  const now=Date.now();
  for(const [key,until] of pending)if(until<=now)pending.delete(key);
  if(pending.has(title))fail('WXS_OPEN_PENDING');
  pending.set(title,now+30000);
  await click();
  if(draft&&before.ids.length){
    await check();
    try{await module.exports.confirmClose(before,title);}
    catch(e){if(e.safeCode==='WXS_CLOSE_FAILED')pending.delete(title);throw e;}
  }
  return {reused:false,before};
}
async function card(title,before,state,mode){
  const win=state.windows?.[0];
  if(!win||!before.ids||before.ids.includes(win.pid)||win.hwnd==='0'||state.windows.length!==1)return {};
  const {stdout}=await require('node:util').promisify(execFile)('powershell.exe',
    ['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',path.join(__dirname,'wxs-card.ps1'),mode],
    {windowsHide:true,timeout:12000,env:{...process.env,WXS_HOST:process.pid,WXS_ID:win.pid,WXS_TICKS:win.ticks,WXS_HWND:win.hwnd,NEIS_DOC_TITLE:title}});
  return JSON.parse(stdout.trim()||'{}');
}
async function closeViewer(title,before,state){
  return (await module.exports.card(title,before,state,'Close')).closed===true;
}
async function withViewer(title,click,check,read){
  const {before,reused}=await openOnce(title,click,check);
  let state=before,result;
  try{
    if(!reused){
      const deadline=Date.now()+12500;
      do{
        await check();
        state=await module.exports.viewer(title);
        if(state.starts.length)break;
        await new Promise(r=>setTimeout(r,240));
      }while(Date.now()<deadline);
      if(!state.starts.length)fail('WXS_VIEWER_NOT_READY');
      pending.delete(title);
    }
    await check();
    const info=reused?{}:await module.exports.card(title,before,state,'Inspect');
    if(!reused&&!info.ready)fail(info.code||'WXS_CARD_UNCONFIRMED');
    await check();
    result=read?await read(state):{opened:true};
    result.reused=reused;
    if(info.notice)result.notice=info.notice;
    return result;
  }finally{
    if(!reused&&state!==before&&state.starts.length){
      await check();
      const closed=await module.exports.closeViewer(title,before,state).catch(()=>false);
      if(result){
        result.viewerClosed=closed;
        if(!closed)result.needsInspection=true;
      }
    }
  }
}
async function saveBody(title,number,click,check,work){
  return withViewer(title,click,check,async state=>{
    const result=await new Promise((resolve,reject)=>{
      const proc=spawn('python',['-I','-B','-X','utf8',path.join(__dirname,'wxs-body.py')],{windowsHide:true,timeout:22000});
      let raw='';
      proc.stdout.on('data',b=>raw+=b);
      proc.stderr.resume();
      proc.on('error',reject);
      proc.stdin.on('error',reject);
      proc.on('close',()=>{try{resolve(JSON.parse(raw));}catch(e){reject(e);}});
      proc.stdin.end(JSON.stringify({folder:state.folder,desktop:work??state.desktop,title,number,started:state.starts[0],wait:14}));
    }).catch(()=>fail('WXS_PYTHON_UNAVAILABLE'));
    if(!result.verified)fail(result.code||'WXS_SAVE_FAILED');
    return result;
  });
}
async function documentDirectory(title,work){
  if(!title||/[<>:"/\\|?*\x00-\x1f]|[. ]$/.test(title)||/^(con|aux|prn|nul|com\d|lpt\d)(\.|$)/i.test(title))fail('WXS_INVALID_NAME');
  const desktop=work??(await viewer(title)).desktop;
  const fs=require('node:fs/promises');
  if(!/^[A-Za-z]:[\\/]/.test(desktop)||(await fs.lstat(desktop)).isSymbolicLink())fail('WXS_INVALID_PATH');
  const dest=path.join(desktop,title);
  await fs.mkdir(dest).catch(e=>{if(e.code!=='EEXIST')throw e;});
  const stat=await fs.lstat(dest);
  if(!stat.isDirectory()||stat.isSymbolicLink())fail('WXS_INVALID_PATH');
  return dest;
}
module.exports={confirmClose,withViewer,card,saveBody,documentDirectory,viewer,openOnce,closeViewer};
