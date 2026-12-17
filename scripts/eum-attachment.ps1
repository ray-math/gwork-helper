param([Parameter(Mandatory)][string]$Subject,[switch]$Download)
$ErrorActionPreference='Stop'
$eumGate=[Threading.Mutex]::new($false,'Local\GworkPersonal.Eum.UI')
$hasGate=$false
$focus=$null
try {
 try {$hasGate=$eumGate.WaitOne(45000)} catch [Threading.AbandonedMutexException] {$hasGate=$true}
 if(!$hasGate){throw 'EUM_BUSY_NO_ACTION'}
 $focus=& "$PSScriptRoot/eum-ui.ps1" 
if(!$Subject.Trim() -or $Subject -match '[\r\n]' -or $Subject.Length -gt 200){throw 'exact subject required'}
Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes
$e=[Windows.Automation.AutomationElement];$ts=[Windows.Automation.TreeScope];$all=[Windows.Automation.Condition]::TrueCondition
$processId=(Get-Process ucware_m).Id
function Get-EumWindows {$e::RootElement.FindAll($ts::Children,[Windows.Automation.PropertyCondition]::new($e::ProcessIdProperty,[int]$processId))}
function Get-EumNodes($w){$w.FindAll($ts::Descendants,$all)}
$wins=Get-EumWindows
if(($wins|Where-Object {$_.Current.ClassName -eq 'TFM_ucw_in_out_box.UnicodeClass'}) -and !($wins|Where-Object {$_.Current.ClassName -eq 'TFM_ucw_recv_msg.UnicodeClass'})){
 $null=& "$PSScriptRoot/eum-pc.ps1" recv
 $wins=Get-EumWindows
}

Add-Type -AssemblyName Accessibility
Add-Type -IgnoreWarnings -WarningAction SilentlyContinue -ReferencedAssemblies ([Accessibility.IAccessible].Assembly.Location) -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public class AttachmentView {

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
$windows=@($wins|Where-Object {$_.Current.ClassName -eq 'TFM_ucw_recv_msg.UnicodeClass' -or ($_.Current.ClassName -eq 'TFM_ucw_in_out_box.UnicodeClass' -and @(Get-EumNodes $_|Where-Object {$_.Current.Name -eq '받은쪽지' -and $_.Current.ClassName -eq 'TcxTabSheet'}).Count -eq 1)})
$check=@'
const fs=require('node:fs'),path=require('node:path');
const {parseAttachments,downloadRoots}=require(path.join(process.argv[1],'../services/gwetalk/gwe-attachments.cjs'));
const profile=JSON.parse(fs.readFileSync(path.join(process.argv[1],'../private/profile.json'),'utf8').replace(/^\uFEFF/,''));
const me=profile.person?.name||profile.profile?.name;
const db=new (require('node:sqlite').DatabaseSync)(path.join(process.env.GWE_TALK_HOME||path.join(process.env.SystemDrive||'C:','/UCWARE/GWE Talk'),'Data/message/msg_data.db'),{readOnly:true});
db.exec('PRAGMA query_only=ON;PRAGMA trusted_schema=OFF;BEGIN');
const owners=db.prepare("SELECT DISTINCT msg_owner_id FROM tbl_message WHERE msg_kind='send' AND msg_owner_id=msg_send_id AND msg_send_name=? LIMIT 2").all(me);
if(owners.length!==1||!owners[0].msg_owner_id)process.exit(2);
const roots=downloadRoots();
const rows=db.prepare("SELECT msg_srh_content,msg_subject,msg_send_name,msg_file_list,msg_read_date,msg_send_date FROM tbl_message WHERE msg_owner_id=? AND msg_kind='recv' AND group_id='recv' AND msg_subject=? LIMIT 2").all(owners[0].msg_owner_id,process.argv[2]);
db.close();

const compact=s=>String(s||'').replace(/\s+/g,'');

if(rows.length!==1||!/^[12]\d{13}/.test(rows[0].msg_read_date||''))process.exit(3);
const files=parseAttachments(rows[0].msg_file_list,roots),text=compact(rows[0].msg_srh_content);
if(!files.length||files.length>20||files.length!==rows[0].msg_file_list.replace(/\|$/,'').split('|').length/4)process.exit(4);
const shown=JSON.parse(fs.readFileSync(0,'utf8').replace(/^\uFEFF/,''));
const matches=shown.map((s,i)=>[compact(s),i]).filter(([s])=>s.length>=24&&s===text);
const safe=files.every(f=>/\.(pdf|hwp|hwpx|xlsx|docx|pptx)$/i.test(f.name)&&f.bytes>0&&f.bytes<=52428800&&!roots.some(d=>fs.existsSync(path.join(d,f.name))));
console.log(JSON.stringify({index:matches.length===1?matches[0][1]:-1,safe,total:files.length,local:files.filter(f=>f.localPath).length}));
'@
function Get-AttachmentMatch {
 $texts=@(foreach($w in $windows){
  $ed=@(Get-EumNodes $w|Where-Object {$_.Current.ClassName -eq 'Internet Explorer_Server'})
  if($ed.Count -eq 1){[string][AttachmentView]::Body($ed[0].Current.NativeWindowHandle).body.innerText}else{''}
 })
 $s=ConvertTo-Json -InputObject $texts -Compress | node --no-warnings -e $check $PSScriptRoot $Subject
 if($LASTEXITCODE -ne 0){throw 'one read message with attachments required'}
 $s|ConvertFrom-Json
}
$a=Get-AttachmentMatch
$state='OPEN_RECEIVED_MESSAGE'
if($a.local -eq $a.total){$state='VERIFIED_LOCAL'}
elseif($a.index -ge 0){
 $window=$windows[$a.index]
 $buttons=@(Get-EumNodes $window|Where-Object {$_.Current.ControlType -eq [Windows.Automation.ControlType]::Button -and $_.Current.IsEnabled -and !$_.Current.IsOffscreen -and ($_.Current.Name -in @('모든 파일 다운로드','첨부파일 전체 다운로드','전체 파일 다운로드') -or $_.Current.HelpText -ceq '클릭시 모든 파일을 다운로드 합니다')})
 $state='USE_DOWNLOAD_BUTTON'
 if($buttons.Count -eq 1 -and $a.safe){
  $state='DOWNLOAD_AVAILABLE'
  if($Download){
   $again=Get-AttachmentMatch
   if(!$again.safe -or $again.index -ne $a.index -or $again.total -ne $a.total){throw 'target changed'}
   $buttons[0].GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke()
   $state='CHECK_DOWNLOAD'
   for($i=0;$i -lt 10;$i++){
    Start-Sleep -Milliseconds 600
    $a=Get-AttachmentMatch
    if($a.local -eq $a.total){$state='VERIFIED_LOCAL';break}
   }
  }
 }
}
@{state=$state;total=$a.total;local=$a.local;verified=$state -eq 'VERIFIED_LOCAL'}|ConvertTo-Json -Compress
} finally {
 if($focus){$focus.Dispose()}
 if($hasGate){$eumGate.ReleaseMutex()}
 $eumGate.Dispose()
}
