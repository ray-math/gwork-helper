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
async function openOnce(title,click,check){
  const before=await module.exports.viewer(title);
  await check();
  if(before.starts.length){pending.delete(title);return {reused:true,before};}
  const now=Date.now();
  for(const [key,until] of pending)if(until<=now)pending.delete(key);
  if(pending.has(title))fail('WXS_OPEN_PENDING');
  pending.set(title,now+30000);
  await click();
  return {reused:false,before};
}
async function closeViewer(title,before,state){
  const win=state.windows?.[0];
  if(!win||!before.ids||before.ids.includes(win.pid)||win.hwnd==='0')return false;
  // Only a dedicated Edge child showing the read-only document card. Never discard or confirm.
  const code=`
    $ErrorActionPreference='Stop'
    $app=Get-Process -Id $env:WXS_ID
    $exe=Join-Path \${env:ProgramFiles(x86)} 'kedu\\WXSClient.exe'
    if($app.Path -ne $exe -or "$($app.StartTime.Ticks)" -ne $env:WXS_TICKS -or "$($app.MainWindowHandle)" -ne $env:WXS_HWND -or $app.MainWindowTitle -cne $env:NEIS_DOC_TITLE){return}
    $parent=(Get-CimInstance Win32_Process -Filter "ProcessId=$($app.Id)").ParentProcessId
    $edge=Get-CimInstance Win32_Process -Filter "ProcessId=$parent AND Name='msedge.exe'"
    if($edge.ParentProcessId -ne [int]$env:WXS_HOST -or $edge.CommandLine -notmatch 'remote-debugging-pipe'){return}
    Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes
    $root=[System.Windows.Automation.AutomationElement]::FromHandle($app.MainWindowHandle)
    if(!$root.Current.IsEnabled -or $root.Current.ProcessId -ne $app.Id){return}
    $names=@($root.FindAll([System.Windows.Automation.TreeScope]::Descendants,[System.Windows.Automation.Condition]::TrueCondition) | ForEach-Object {$_.Current.Name})
    if($names -cnotcontains '문서관리카드조회' -or $names -cnotcontains '본문복사' -or $names -match '임시저장|결재올림|상신'){return}
    $app.Refresh()
    if($app.MainWindowTitle -ceq $env:NEIS_DOC_TITLE -and "$($app.MainWindowHandle)" -eq $env:WXS_HWND -and $root.Current.IsEnabled -and $app.CloseMainWindow() -and $app.WaitForExit(1300)){'closed'}
  `;
  const {stdout}=await require('node:util').promisify(execFile)('powershell.exe',
    ['-NoProfile','-NonInteractive','-Command',code],{windowsHide:true,timeout:6500,
      env:{...process.env,WXS_HOST:process.pid,WXS_ID:win.pid,WXS_TICKS:win.ticks,WXS_HWND:win.hwnd,NEIS_DOC_TITLE:title}});
  return stdout.trim()==='closed';
}
async function saveBody(title,number,click,check,work){
  const {before,reused}=await openOnce(title,click,check);
  let state=before;
  if(!reused){
    for(let i=0;i<8;i++){
      await new Promise(r=>setTimeout(r,500));
      await check();
      state=await viewer(title);
      if(state.starts.length)break;
    }
  }
  if(!state.starts.length)fail('WXS_VIEWER_NOT_READY');
  await check();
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
  if(!reused){
    pending.delete(title);
    await check();
    result.viewerClosed=await closeViewer(title,before,state).catch(()=>false);
  }
  return result;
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
module.exports={saveBody,documentDirectory,viewer,openOnce,closeViewer};
