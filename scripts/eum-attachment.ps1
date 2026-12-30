param([Parameter(Mandatory)][string]$Subject,[string]$Sender,[string]$ReceivedAt,[switch]$Download,[switch]$AllowFocus,[ValidateRange(0,20)][int]$Index=0)
$ErrorActionPreference='Stop'
$stage='LOCAL_LOOKUP'
$check=@'
const fs=require('node:fs'),path=require('node:path');
const {parseAttachments,downloadRoots,localDirectory,saveVerifiedAttachment}=require(path.join(process.argv[1],'../services/gwetalk/gwe-attachments.cjs'));
const profile=JSON.parse(fs.readFileSync(path.join(process.argv[1],'../private/profile.json'),'utf8').replace(/^\uFEFF/,''));
const me=profile.person?.name||profile.profile?.name;
const db=new (require('node:sqlite').DatabaseSync)(path.join(process.env.GWE_TALK_HOME||path.join(process.env.SystemDrive||'C:','/UCWARE/GWE Talk'),'Data/message/msg_data.db'),{readOnly:true});
db.exec('PRAGMA query_only=ON;PRAGMA trusted_schema=OFF;BEGIN');
const owners=db.prepare("SELECT DISTINCT msg_owner_id FROM tbl_message WHERE msg_kind='send' AND msg_owner_id=msg_send_id AND msg_send_name=? LIMIT 2").all(me);
if(owners.length!==1||!owners[0].msg_owner_id)process.exit(2);
const downloads=process.argv[6];
const roots=downloadRoots(undefined,downloads);
for(const folder of process.argv.slice(7,9)){
 if(folder&&path.isAbsolute(folder)&&!roots.includes(folder))roots.push(folder);
}
const [subject,source,stamp,index]=process.argv.slice(2);
const sender=source.slice(1),at=stamp.slice(1);
const rows=db.prepare("SELECT msg_srh_content,msg_send_name,msg_file_list,msg_read_date,msg_recv_date FROM tbl_message WHERE msg_owner_id=? AND msg_kind='recv' AND group_id='recv' AND msg_subject=? AND (?='' OR msg_send_name=?) AND (?='' OR substr(msg_recv_date,1,14)=?) LIMIT 2").all(owners[0].msg_owner_id,subject,sender,sender,at,at);
const {body,deliver,names}=JSON.parse(fs.readFileSync(0,'utf8').replace(/^\uFEFF/,''));
if(rows.length===1&&rows[0].msg_srh_content){
  const norm=s=>String(s||'').replace(/\s+/g,'');
  const text=norm(rows[0].msg_srh_content);
  let hits=0;
  if(body)for(const r of db.prepare("SELECT msg_srh_content FROM tbl_message WHERE msg_owner_id=? AND msg_kind='recv' AND group_id='recv'").iterate(owners[0].msg_owner_id)){
    if(norm(r.msg_srh_content)===text&&++hits>1)break;
  }
  rows[0].unique=hits===1;
}
db.close();
if(rows.length!==1)process.exit(3);
const files=parseAttachments(rows[0].msg_file_list,roots,process.argv[9]==='verify');
if(!files.length||files.length>20||files.length!==rows[0].msg_file_list.replace(/\|$/,'').split('|').length/4||+index>files.length)process.exit(4);
const missing=[],blocked=[];
files.forEach((f,i)=>{
 if(f.localPath||(+index&&+index!==i+1))return;
 missing.push(i+1);
 if(!/\.(pdf|hwp|hwpx|xlsx|docx|pptx|jpe?g|png)$/i.test(f.name)||f.bytes<=0||f.bytes>52428800||roots.some(d=>fs.existsSync(path.join(d,f.name)))||files.some((g,j)=>j!==i&&g.name.toLowerCase()===f.name.toLowerCase()))blocked.push(i+1);
});

if(deliver?.length){
 if(missing.length||names!==files.map(f=>f.name).join('|')||!deliver.every(i=>saveVerifiedAttachment(files[i-1],downloads)))process.exit(5);
}
const compact=s=>String(s||'').replace(/\s+/g,'');
const text=compact(rows[0].msg_srh_content),shown=compact(body);
console.log(JSON.stringify({hashes:files.map(f=>f.sha256||null),names:files.map(f=>f.name),root:localDirectory(downloads)?downloads:null,match:rows[0].unique===true&&!!text&&(shown===text||shown.replace(/[\u{10000}-\u{10FFFF}]/gu,"�".repeat(6))===text),read:/^[12]\d{13}/.test(rows[0].msg_read_date||''),total:files.length,local:files.filter(f=>f.localPath).length,missing,blocked}));
'@
$docs=[Environment]::GetFolderPath('MyDocuments')
$known=(Get-ItemProperty -LiteralPath 'HKCU:/Software/Microsoft/Windows/CurrentVersion/Explorer/User Shell Folders' -ErrorAction SilentlyContinue).'{374DE290-123F-4565-9164-39C4925E467B}'
if(!$known){$known=Join-Path $HOME 'Downloads'}
$messenger=Join-Path $docs '메신저 다운로드'
$english=Join-Path $docs 'Messenger Download'
function Check-Files([string]$body='',[switch]$Verify,[int[]]$Deliver=@()){
 $validation=if($Verify){'verify'}else{'fast'}
 $s=@{body=$body;deliver=$Deliver;names=$originalNames}|ConvertTo-Json -Compress|node --no-warnings -e $check $PSScriptRoot $Subject "s$Sender" "t$utc" $Index $known $messenger $english $validation
 if($LASTEXITCODE){throw $(switch($LASTEXITCODE){2{'OWNER_UNVERIFIED'}3{'MESSAGE_NOT_UNIQUE'}4{'ATTACHMENT_INVALID'}5{'DOWNLOAD_UNVERIFIED'}default{'LOCAL_LOOKUP_FAILED'}})}
 $s|ConvertFrom-Json
}
function Result($state){
 if($state -eq 'DOWNLOADED_VERIFIED'){
  $checked=Check-Files -Verify -Deliver $requested
  if($checked.missing.Count -or ($checked.names -join '|') -cne ($a.names -join '|')){$state='DOWNLOAD_UNVERIFIED'}
  $a=$checked
 }
 @{state=$state;stage=$stage;sha256=$a.hashes;total=$a.total;local=$a.local;verified=$state -in 'VERIFIED_LOCAL','DOWNLOADED_VERIFIED';index=$Index;missing=$a.missing;blocked=$a.blocked}|ConvertTo-Json -Compress
}
$a=$null
$utc=''
if($ReceivedAt -and $ReceivedAt -notmatch '^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$'){return Result INVALID_RECEIVED_AT}
if($ReceivedAt){$utc=[datetime]::ParseExact($ReceivedAt,'yyyy-MM-dd HH:mm:ss',$null).AddHours(-9).ToString('yyyyMMddHHmmss')}
$window=$null
$openedHere=$false
$hasGate=$false
$focus=$null
$eumGate=$null
try {
 $a=Check-Files -Verify
 if(!$a.missing.Count){
  if($Download){
   $originalNames=$a.names -join '|'
   $selected=if($Index){@($Index)}else{1..$a.total}
   $a=Check-Files -Verify -Deliver @($selected)
  }
  return Result VERIFIED_LOCAL
 }
 if(!$Download){return Result MISSING_LOCAL}
 if([string]::IsNullOrWhiteSpace($Sender)){return Result SENDER_REQUIRED}
 if(!$ReceivedAt){return Result RECEIVED_AT_REQUIRED}
 if(!$a.read){return Result UNREAD_MESSAGE}
 if($a.blocked.Count){return Result FILE_CONFLICT_OR_UNSUPPORTED}
 if(!$a.root){return Result DOWNLOAD_FOLDER_UNKNOWN}
 $stage='OPEN_MESSAGE'
$eumGate=[Threading.Mutex]::new($false,'Local\GworkPersonal.Eum.UI')

 try {$hasGate=$eumGate.WaitOne(45000)} catch [Threading.AbandonedMutexException] {$hasGate=$true}
 if(!$hasGate){throw 'EUM_BUSY_NO_ACTION'}
 & "$PSScriptRoot/eum-ui.ps1" -LayoutOnly
 if($AllowFocus){$focus=& "$PSScriptRoot/eum-ui.ps1"}
if(!$Subject.Trim() -or $Subject -match '[\r\n]' -or $Subject.Length -gt 200){throw 'exact subject required'}
Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes
$e=[Windows.Automation.AutomationElement];$ts=[Windows.Automation.TreeScope];$all=[Windows.Automation.Condition]::TrueCondition
$processId=(Get-Process ucware_m -ErrorAction SilentlyContinue).Id
if(!$processId){return Result EUM_NOT_RUNNING}
if(@($processId).Count -ne 1){return Result MULTIPLE_CLIENTS}
function Get-EumWindows {$e::RootElement.FindAll($ts::Children,[Windows.Automation.PropertyCondition]::new($e::ProcessIdProperty,[int]$processId))}
function Get-EumNodes($w){$w.FindAll($ts::Descendants,$all)}

Add-Type -AssemblyName Accessibility
Add-Type -IgnoreWarnings -WarningAction SilentlyContinue -ReferencedAssemblies ([Accessibility.IAccessible].Assembly.Location) -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public class AttachmentView {
[DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
[DllImport("user32.dll")] static extern int GetWindowThreadProcessId(IntPtr h,out int process);
public static bool Busy(int pid){int active;GetWindowThreadProcessId(GetForegroundWindow(),out active);return active==0||active==pid;}
[DllImport("user32.dll",EntryPoint="SendMessageW",CharSet=CharSet.Unicode)] public static extern IntPtr SetText(IntPtr h,int m,int n,string s);
[DllImport("user32.dll",EntryPoint="SendMessageW",CharSet=CharSet.Unicode)] static extern IntPtr Text(IntPtr h,int m,int n,System.Text.StringBuilder b);
public static string Value(IntPtr h){var s=new System.Text.StringBuilder(1024);Text(h,13,1024,s);return s.ToString();}

[DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h,int msg,int w,int l);

[DllImport("user32.dll")] static extern IntPtr SendMessageTimeout(IntPtr hwnd,uint msg,IntPtr w,IntPtr l,uint flags,uint ms,out IntPtr result);
[DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int RegisterWindowMessage(string name);
[DllImport("oleacc.dll")] static extern int ObjectFromLresult(IntPtr l,ref Guid iid,IntPtr w,[MarshalAs(UnmanagedType.Interface)]out object result);
public static object Body(IntPtr h){
Guid iid=new Guid("332C4425-26CB-11D0-B483-00C04FD90119");object doc;
IntPtr r;
if(SendMessageTimeout(h,(uint)RegisterWindowMessage("WM_HTML_GETOBJECT"),IntPtr.Zero,IntPtr.Zero,2,1000,out r)==IntPtr.Zero||r==IntPtr.Zero||ObjectFromLresult(r,ref iid,IntPtr.Zero,out doc)!=0)return null;
return doc;
}

}
'@

function Read-Target {
 $el=$e::FromHandle([IntPtr]$handle)
 if($el.Current.ProcessId -ne $processId -or $el.Current.ClassName -ne 'TFM_ucw_recv_msg.UnicodeClass' -or !$el.Current.IsEnabled){throw 'WINDOW_CHANGED'}
 $ed=@(Get-EumNodes $el|Where-Object {$_.Current.ClassName -eq 'Internet Explorer_Server'})
 if($ed.Count -ne 1){throw 'BODY_UNAVAILABLE'}
 Check-Files ([string][AttachmentView]::Body($ed[0].Current.NativeWindowHandle).body.innerText)
}
function Complete-SaveDialog($row){
 $dialogs=@(Get-EumWindows|Where-Object {$_.Current.ClassName -eq '#32770'})
 if(!$dialogs.Count){return}
 if($dialogs.Count -ne 1 -or $dialogs[0].Current.Name -ne '다른 이름으로 저장' -or $window.Current.IsEnabled){throw 'UNEXPECTED_DIALOG'}
 $dn=Get-EumNodes $dialogs[0]
 $ed=@($dn|Where-Object {$_.Current.AutomationId -eq '1148' -and $_.Current.ClassName -eq 'Edit'})
 $ok=@($dn|Where-Object {$_.Current.AutomationId -eq '1' -and $_.Current.ClassName -eq 'Button' -and $_.Current.Name -match '^저장'})
 if($ed.Count -ne 1 -or $ok.Count -ne 1){throw 'SAVE_DIALOG_CHANGED'}
 $fh=$ed[0].Current.NativeWindowHandle
 $name=$a.names[$row-1]
 if([AttachmentView]::Value($fh) -cnotin @($name,[IO.Path]::GetFileNameWithoutExtension($name))){throw 'SAVE_NAME_MISMATCH'}
 if(!$a.root -or $a.root -notmatch '^[a-z]:[\\/]' -or !(Test-Path -LiteralPath $a.root -PathType Container)){throw 'DOWNLOAD_FOLDER_UNKNOWN'}
 $path=Join-Path $a.root $name
 if((Test-Path -LiteralPath $path) -or [AttachmentView]::SetText($fh,12,0,$path) -ne 1 -or [AttachmentView]::Value($fh) -cne $path){throw 'SAVE_PATH_CONFLICT'}
 if(![AttachmentView]::PostMessage($ok[0].Current.NativeWindowHandle,245,0,0)){throw 'SAVE_CONTROL_FAILED'}
}
$existing=@(Get-EumWindows|Where-Object {$_.Current.ClassName -eq 'TFM_ucw_recv_msg.UnicodeClass'})
if(Get-EumWindows|Where-Object {$_.Current.ClassName -in '#32770','TFM_ucw_msgbox.UnicodeClass'}){return Result OTHER_DIALOG_ACTIVE}
if($existing.Count -gt 1){return Result OTHER_WINDOW_ACTIVE}
if($existing.Count){$handle=$existing[0].Current.NativeWindowHandle}
elseif(!$AllowFocus){return Result OPEN_MESSAGE_REQUIRED}
else{$handle=& "$PSScriptRoot/eum-reply.ps1" -Name $Sender -Subject $Subject -ReceivedAt $ReceivedAt -OpenOnly; $openedHere=$true}
$window=$e::FromHandle([IntPtr]$handle)
if(!$AllowFocus -and [AttachmentView]::Busy($processId)){return Result USER_ACTIVE}
$stage='VERIFY_MESSAGE'
if($openedHere){Start-Sleep -Milliseconds 120}
for($i=0;$i -lt 4;$i++){
 $a=Read-Target
 if($a.match){break}
 Start-Sleep -Milliseconds 120
}
if(!$a.match){return Result BODY_MISMATCH}
function Test-Quiet {
 if($AllowFocus){return $true}
 if([AttachmentView]::Busy($processId)){return $false}
 $folder=@(Get-EumNodes $window|Where-Object {$_.Current.Name -match '^파일 다운로드 완료\s*후 저장 폴더 열기$'})
 if($folder.Count -ne 1){return $false}
 $toggle=$null
 if($folder[0].TryGetCurrentPattern([Windows.Automation.TogglePattern]::Pattern,[ref]$toggle)){return $toggle.Current.ToggleState -eq [Windows.Automation.ToggleState]::Off}
 $ini=Join-Path (Split-Path (Get-Process -Id $processId).Path) 'ucw_config.ini'
 return ($folder[0].Current.ClassName -eq 'TOnUniCheckBox.UnicodeClass' -and (Select-String -LiteralPath $ini -Pattern '^open_after_download=0$' -Quiet))
}
$stage='DOWNLOAD'
 if(!(Test-Quiet)){return Result CHECK_FOLDER_OR_FOCUS}
 $buttons=@(Get-EumNodes $window|Where-Object {$_.Current.IsEnabled -and !$_.Current.IsOffscreen -and ($_.Current.Name -in @('전부 다운로드','전체 다운로드','모든 파일 다운로드','첨부파일 전체 다운로드','전체 파일 다운로드') -or $_.Current.HelpText -ceq '클릭시 모든 파일을 다운로드 합니다')})

$invoke=$null
$allFiles=(!$Index -and $a.missing.Count -eq $a.total -and $buttons.Count -eq 1 -and
 $buttons[0].TryGetCurrentPattern([Windows.Automation.InvokePattern]::Pattern,[ref]$invoke))
$originalNames=$a.names -join '|'
$requested=if($Index){@($Index)}else{1..$a.total}
foreach($row in @($a.missing)){
 $stage='DOWNLOAD'
 $a=Read-Target
 if(!$a.match -or $a.blocked.Count -or ($a.names -join "|") -cne $originalNames){return Result TARGET_CHANGED}
 if($row -notin $a.missing){continue}
 if(!(Test-Quiet)){return Result CHECK_FOLDER_OR_FOCUS}
 if($allFiles -and $a.missing.Count -eq $a.total){
  $invoke.Invoke()
 }else{
  # UCWare classic: attachment row's Save link, scoped to this file view.
  $views=@(Get-EumNodes $window|Where-Object {$_.Current.ClassName -eq 'TOnUniChatView' -and !$_.Current.IsOffscreen -and $_.Current.IsEnabled})
  if($views.Count -ne 1){return Result SAVE_CONTROL_UNAVAILABLE}
  $h=$views[0].Current.NativeWindowHandle
  $anchor=@(Get-EumNodes $window|Where-Object {$_.Current.ClassName -eq 'TOnUniBitBtn.UnicodeClass' -and $_.Current.Name -eq '...' -and !$_.Current.IsOffscreen})
  if($anchor.Count -ne 1){return Result UNSUPPORTED_FILE_LAYOUT}
  $m=[EumLayout]::Metrics($h)
  $ref=[EumLayout]::Metrics($anchor[0].Current.NativeWindowHandle)
  if($m[2] -ne $ref[2]){return Result EUM_VIEW_CHANGED}
  $scale=[EumLayout]::Scale($ref[0],$ref[1],$m[2],24,22)
  if(!$AllowFocus -and $scale -ne 1){return Result UNSUPPORTED_FILE_LAYOUT}
  # Use the native Save link and verify each write before proceeding.
  $pos=[EumLayout]::Position($m[0],$m[1],$scale,$row,($scale -ne 1))
  if(([EumLayout]::Metrics($h) -join ',') -ne ($m -join ',')){return Result EUM_VIEW_CHANGED}
  foreach($m in 512,513,514){if(![AttachmentView]::PostMessage($h,$m,[int]($m -eq 513),$pos)){throw 'SAVE_CONTROL_FAILED'}}
 }
 if($env:GWORK_EUM_DIAGNOSTIC -eq '1'){Write-Verbose -Verbose "row=$row scale=$scale pos=$pos"}
 $stage='VERIFY_DOWNLOAD'
 $dialogHandled=$false
 for($i=0;$i -lt 35;$i++){
  Start-Sleep -Milliseconds $(if($i -lt 4){140}else{450})
  if(!$dialogHandled -and !$allFiles -and (Get-EumWindows|Where-Object {$_.Current.ClassName -eq '#32770'})){if(!$AllowFocus){return Result SAVE_DIALOG_ACTIVE};Complete-SaveDialog $row; $dialogHandled=$true; if($env:GWORK_EUM_DIAGNOSTIC -eq '1'){Write-Verbose -Verbose "save dialog handled"}}
  $a=Check-Files
  if(!$a.missing.Count -and ($a.names -join '|') -ceq $originalNames){return Result DOWNLOADED_VERIFIED}
  if(!$allFiles -and $row -notin $a.missing){break}
 }
 if($allFiles){return Result DOWNLOAD_UNVERIFIED}
}
Result DOWNLOAD_UNVERIFIED
} catch {
 $reason=$_.Exception.GetBaseException().Message
 if($env:GWORK_EUM_DIAGNOSTIC -eq '1'){Write-Verbose -Verbose ($_.FullyQualifiedErrorId+' '+$_.ScriptStackTrace)}
 if($reason -match 'not in active inbox page'){$reason='NOT_ON_CURRENT_PAGE'}
 elseif($_.Exception -is [UnauthorizedAccessException]){$reason='ACCESS_DENIED'}
 elseif($reason -cnotmatch '^[A-Z_]+$'){$reason=$stage+'_FAILED'}
 Result $reason
} finally {
 try{if($openedHere -and $window -and $window.Current.IsEnabled -and $window.Current.NativeWindowHandle -eq $handle -and $window.Current.ClassName -eq 'TFM_ucw_recv_msg.UnicodeClass'){
  $null=[AttachmentView]::PostMessage($handle,16,0,0)
 }}catch{Write-Warning "READ_WINDOW_CLEANUP_UNVERIFIED"}
 if($focus){$focus.Dispose()}
 if($hasGate){$eumGate.ReleaseMutex()}
 if($eumGate){$eumGate.Dispose()}
}
