param([string]$School,[string]$ReceivedAt,[Parameter(Mandatory)][string]$Name,
      [Parameter(Mandatory)][string]$Subject,[string]$Content,[string[]]$Attachment,[switch]$InspectOnly,[switch]$ContinueReply,[switch]$OpenOnly)
if($OpenOnly -and ($ContinueReply -or $Content -or $Attachment -or $InspectOnly)){throw "OPEN_ONLY_CONFLICT"}
$ErrorActionPreference='Stop'
$eumGate=[Threading.Mutex]::new($false,'Local\GworkPersonal.Eum.UI')
$hasGate=$false
$focus=$null
$searchHandle=0
try {
 try {$hasGate=$eumGate.WaitOne(45000)} catch [Threading.AbandonedMutexException] {$hasGate=$true}
 if(!$hasGate){throw 'EUM_BUSY_NO_ACTION'}
 $focus=& "$PSScriptRoot/eum-ui.ps1" 
if(!$Subject.Trim() -or $Subject -match '[\r\n]|,\s*(제목|수신일시|발신인)\s*:' -or ($ContinueReply -and !$InspectOnly -and [string]::IsNullOrWhiteSpace($Content))){throw 'subject or content missing'}
if(!$Name.Trim() -or ($ReceivedAt -and $ReceivedAt -notmatch '^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$')){throw 'name or ReceivedAt invalid'}
. "$PSScriptRoot/eum-files.ps1"
$items=@(Get-EumFiles $Attachment)
if($Attachment -and (!$Content -or $ContinueReply -or $InspectOnly)){throw 'attach only to a new reply'}
if($PSBoundParameters.ContainsKey('Content') -and !$Content.Trim()){throw 'empty reply'}
$proof=@'
const fs=require('node:fs'),p=require('node:path'),{DatabaseSync}=require('node:sqlite');
const [root,name,subject,at]=process.argv.slice(2);
const profile=JSON.parse(fs.readFileSync(p.join(root,'../private/profile.json'),'utf8').replace(/^\uFEFF/,''));
const me=profile.person?.name||profile.profile?.name;
const home=process.env.GWE_TALK_HOME||p.join(process.env.SystemDrive||'C:','/UCWARE/GWE Talk');
if(!/^[a-z]:[\\/]/i.test(home))throw Error('local install required');
const db=new DatabaseSync(p.join(home,'Data/message/msg_data.db'),{readOnly:true});
db.exec('PRAGMA query_only=ON;PRAGMA trusted_schema=OFF;BEGIN');
const owners=db.prepare("SELECT DISTINCT msg_owner_id FROM tbl_message WHERE msg_kind='send' AND msg_owner_id=msg_send_id AND msg_send_name=? LIMIT 2").all(me);
if(owners.length!==1||!owners[0].msg_owner_id)process.exit(2);
function local(t){
 const v=String(t).slice(0,14);
 if(!/^\d{14}$/.test(v))throw Error('time');
 return new Date(Date.UTC(+v.slice(0,4),+v.slice(4,6)-1,+v.slice(6,8),+v.slice(8,10)+9,+v.slice(10,12),+v.slice(12))).toISOString().slice(0,19).replace('T',' ');
}
const rows=db.prepare("SELECT msg_send_id,msg_send_date,msg_recv_date FROM tbl_message WHERE msg_owner_id=? AND msg_kind='recv' AND group_id='recv' AND msg_subject=? AND msg_send_name=?").all(owners[0].msg_owner_id,subject,name).filter(r=>!at||local(r.msg_recv_date)===at);
db.close();
if(rows.length!==1||!rows[0].msg_send_id)process.exit(3);
console.log(local(rows[0].msg_send_date)+'|'+local(rows[0].msg_recv_date));
'@ | node --no-warnings - $PSScriptRoot $Name $Subject $ReceivedAt
if($LASTEXITCODE -or !$proof){throw 'unverified or ambiguous sender: specify -ReceivedAt yyyy-MM-dd HH:mm:ss'}
$sentTime,$recvTime=$proof.Split('|')|ForEach-Object {[datetime]::ParseExact($_,'yyyy-MM-dd HH:mm:ss',$null).ToString('yyyy-MM-dd tt hh:mm:ss',[cultureinfo]'ko-KR')}
$ErrorActionPreference="Stop"
Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes
$e=[Windows.Automation.AutomationElement];$ts=[Windows.Automation.TreeScope];$all=[Windows.Automation.Condition]::TrueCondition
$processId=(Get-Process ucware_m).Id
function Get-EumWindows {$e::RootElement.FindAll($ts::Children,[Windows.Automation.PropertyCondition]::new($e::ProcessIdProperty,[int]$processId))}
function Get-EumNodes($w){$w.FindAll($ts::Descendants,$all)}
$lh=& "$PSScriptRoot/eum-pc.ps1" recv -PassList
Add-Type -AssemblyName Accessibility
Add-Type -IgnoreWarnings -WarningAction SilentlyContinue -ReferencedAssemblies ([Accessibility.IAccessible].Assembly.Location) -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public class EumReply {
[DllImport("oleacc.dll")] static extern int AccessibleObjectFromWindow(IntPtr h, uint id,ref Guid iid, [MarshalAs(UnmanagedType.Interface)] out object obj);
[DllImport("oleacc.dll")] static extern int AccessibleChildren([MarshalAs(UnmanagedType.Interface)] object obj,int start,int count,[Out,MarshalAs(UnmanagedType.LPArray,SizeParamIndex=2)]object[] kids,out int got);
public static Accessibility.IAccessible Client(IntPtr h){
Guid g=typeof(Accessibility.IAccessible).GUID;object o;
if(AccessibleObjectFromWindow(h,0xfffffffc,ref g,out o)!=0)throw new Exception("unavailable");
return (Accessibility.IAccessible)o;}
[DllImport("user32.dll")]public static extern bool PostMessage(IntPtr h,int msg,IntPtr w,IntPtr l);
[StructLayout(LayoutKind.Sequential)] struct Pt {public int x,y;}
[DllImport("user32.dll")] static extern bool ScreenToClient(IntPtr hwnd,ref Pt p);
[DllImport("user32.dll")] static extern IntPtr SendMessageTimeout(IntPtr hwnd,uint msg,IntPtr w,IntPtr l,uint flags,uint ms,out IntPtr result);
[DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int RegisterWindowMessage(string name);
[DllImport("oleacc.dll")] static extern int ObjectFromLresult(IntPtr l,ref Guid iid,IntPtr w,[MarshalAs(UnmanagedType.Interface)]out object result);
[DllImport("user32.dll",CharSet=CharSet.Unicode)]public static extern IntPtr SendMessage(IntPtr h,int msg,IntPtr w,string l);
public static object Body(IntPtr h){
Guid iid=new Guid("332C4425-26CB-11D0-B483-00C04FD90119");object doc;
IntPtr r;
if(SendMessageTimeout(h,(uint)RegisterWindowMessage("WM_HTML_GETOBJECT"),IntPtr.Zero,IntPtr.Zero,2,1000,out r)==IntPtr.Zero||r==IntPtr.Zero||ObjectFromLresult(r,ref iid,IntPtr.Zero,out doc)!=0)return null;
return doc;
}
public static string Value(IntPtr h){return Client(h).get_accValue(0)??"";}
public static object Row(IntPtr h,string subject,string name,string sent,string recv,bool open){
var a=Client(h); int count=a.accChildCount,got;if(count<1||count>2000)throw new Exception("inbox size");object[] kids=new object[count];
AccessibleChildren(a,0,count,kids,out got);if(got!=count)throw new Exception("incomplete inbox");Accessibility.IAccessible target=null;object id2=null;
for(int i=0;i<got;i++){
var b=kids[i] as Accessibility.IAccessible??a;
object id=kids[i] is int?kids[i]:0;
string row;try{row=(b.get_accDescription(id)??"").Trim();}catch{continue;}
if(row.StartsWith("<file>,  "))row=row.Substring(9).TrimStart();
if(row=="발신인: "+name+",  제목: "+subject+",  수신일시: "+sent+",  수신일시: "+recv){
if(b.get_accRole(id).ToString()!="34"||b.get_accDefaultAction(id)!="두 번 클릭")throw new Exception("unexpected inbox item");
if(target!=null)throw new Exception("ambiguous");
target=b;id2=id;}}
if(target==null)throw new Exception("not in active inbox page");
if(open){target.accSelect(3,id2);if((Convert.ToInt32(target.get_accState(id2))&2)==0)throw new Exception("selection");int x,y,w,height;target.accLocation(out x,out y,out w,out height,id2);
Pt p=new Pt{x=x+Math.Min(w/2,155),y=y+height/2};
if(!ScreenToClient(h,ref p)||p.x<0||p.y<0||w<8||height<4||p.x>32767||p.y>32767)throw new Exception("offscreen");
IntPtr result,pos=(IntPtr)((p.y<<16)|p.x);
if(SendMessageTimeout(h,0x1000+50,IntPtr.Zero,IntPtr.Zero,2,500,out result)==IntPtr.Zero||result.ToInt32()!=1)throw new Exception("not selected");
if(!PostMessage(h,0x203,(IntPtr)1,pos)||!PostMessage(h,0x202,IntPtr.Zero,pos))throw new Exception("unable to open");}
return true;
}
}
'@
function Get-EumWindow($class){Get-EumWindows|Where-Object {$_.Current.ClassName -eq $class}}
function Get-Elements($n){Get-EumNodes $n}
function Get-ReplyWindow($class){
 Get-EumWindows|Where-Object {$_.Current.ClassName -eq "TFM_ucw_$class.UnicodeClass" -and $_.Current.NativeWindowHandle -notin $prior}
}
function Set-InboxQuery([int]$hwnd,[string]$query){
 if([EumReply]::SendMessage($hwnd,12,0,$query) -ne 1 -or [EumReply]::Value($hwnd) -cne $query){throw 'SEARCH_INPUT_FAILED'}
 foreach($m in 256,257){if(![EumReply]::PostMessage($hwnd,$m,13,1)){throw 'SEARCH_SUBMIT_FAILED'}}
}
function Find-InboxSearch {
 $box=@(Get-EumWindow 'TFM_ucw_in_out_box.UnicodeClass')
 if($box.Count -ne 1){throw 'INBOX_UNAVAILABLE'}
 $combo=@(Get-EumNodes $box[0]|Where-Object {$_.Current.ClassName -eq 'TOnUniComboEditNOEDIT.UnicodeClass' -and !$_.Current.IsOffscreen})
 if($combo.Count -ne 1){throw 'SEARCH_CONTROL_UNAVAILABLE'}
 $bar=[Windows.Automation.TreeWalker]::ControlViewWalker.GetParent($combo[0])
 $ed=@(Get-EumNodes $bar|Where-Object {$_.Current.ClassName -eq 'TTntEdit.UnicodeClass' -and $_.Current.IsEnabled -and !$_.Current.IsOffscreen})
 if($ed.Count -ne 1){throw 'SEARCH_CONTROL_UNAVAILABLE'}
 return $ed[0].Current.NativeWindowHandle
}
$pattern='^(?:RE(?:\(\d+\))?|답장)\s*:\s*'+[Regex]::Escape(($Subject -replace '^(?:RE(?:\(\d+\))?|답장)\s*:\s*',''))+'$'
$prior=@()
$existing=$false
if(!$ContinueReply){
 for($i=0;;$i++){
  try{$null=[EumReply]::Row($lh,$Subject,$Name,$sentTime,$recvTime,$false);break}
  catch{
   if($i -ge 28 -or $_.Exception.GetBaseException().Message -notin 'inbox size','not in active inbox page'){throw}
   if($i -eq 2){
    $hSearch=Find-InboxSearch
    if([EumReply]::Value($hSearch)){throw 'EXISTING_SEARCH_PRESERVED'}
    $searchHandle=$hSearch
    Set-InboxQuery $searchHandle $Subject
   }
   Start-Sleep -Milliseconds 80
  }
 }
 if($InspectOnly){return '{"senderVerified":true,"sent":false}'}
 $wins=Get-EumWindows
 if($wins|Where-Object {$_.Current.ClassName -in @('TFM_ucw_recv_msg.UnicodeClass','TFM_ucw_msgbox.UnicodeClass','#32768','#32770')}){throw 'existing message window preserved'}
 foreach($editor in $(if(!$OpenOnly){Get-EumWindow 'TFM_ucw_send_msg.UnicodeClass'})){
  if(Get-EumNodes $editor|Where-Object {$_.Current.ClassName -eq 'TTntEdit.UnicodeClass' -and [EumReply]::Value($_.Current.NativeWindowHandle) -match $pattern}){
   if($Attachment){throw 'existing reply: check attachments'}
   $existing=$true
   $ContinueReply=$true
  }
 }
}
if(!$ContinueReply){
 $prior=@($wins|ForEach-Object {$_.Current.NativeWindowHandle})
 for($i=0;$i -lt 32;$i++){
  if($i -in 0,12){$null=[EumReply]::Row($lh,$Subject,$Name,$sentTime,$recvTime,$true)}
  Start-Sleep -Milliseconds 75
  $msg=@(Get-ReplyWindow recv_msg)
  if($msg.Count -or (Get-ReplyWindow msgbox)){break}
 }
 if($msg.Count -ne 1 -or !$msg[0].Current.IsEnabled){throw 'received message not verified'}
 if($OpenOnly){return $msg[0].Current.NativeWindowHandle}
 $nodes=Get-EumNodes $msg[0]
 $reply=@($nodes|Where-Object {$_.Current.Name -ceq '답장' -and $_.Current.ControlType -eq [Windows.Automation.ControlType]::Button -and $_.Current.IsEnabled -and !$_.Current.IsOffscreen})
 if($reply.Count -eq 1){$reply[0].GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke()}
 else{
  # Classic UCWare toolbar has no accessible button labels. Only the known 100% layout.
  $bar=@($nodes|Where-Object {$_.Current.ClassName -eq 'TPanel' -and $_.Current.BoundingRectangle.Height -eq 62 -and $_.Current.BoundingRectangle.Width -gt 480 -and !$_.Current.IsOffscreen})
  if($bar.Count -ne 1 -or $reply.Count){return '{"opened":true,"next":"SELECT_REPLY","sent":false}'}
  foreach($k in 512,513,514){$null=[EumReply]::PostMessage($bar[0].Current.NativeWindowHandle,$k,[int]($k -eq 513),((25 -shl 16)+107))}
 }
 $answered=$false
 for($i=0;$i -lt 40;$i++){
  Start-Sleep -Milliseconds 75
  if(Get-ReplyWindow send_msg){break}
  $dialog=@(Get-ReplyWindow msgbox)
  if(!$answered -and $dialog.Count -eq 1 -and !$msg[0].Current.IsEnabled){
   $buttons=@(Get-EumNodes $dialog[0]|Where-Object {$_.Current.ClassName -eq 'TOnUniBitBtn.UnicodeClass'})
   $panel=@(Get-EumNodes $dialog[0]|Where-Object {$_.Current.ClassName -eq 'TOnGradientPanel' -and $_.Current.BoundingRectangle.Width -eq 346 -and $_.Current.BoundingRectangle.Height -eq 147})
   $yes=@($buttons|Where-Object {$_.Current.Name -ceq '예(Y)'})
   if($buttons.Count -ne 2 -or $yes.Count -ne 1 -or $buttons.Current.Name -notcontains '아니오(N)' -or $panel.Count -ne 1){throw 'check original inclusion dialog'}
   $answered=[EumReply]::PostMessage($yes[0].Current.NativeWindowHandle,245,0,0)
   if(!$answered){throw 'original inclusion pending'}
  }
 }
 if($i -ge 40){throw "reply not opened"}
 
}
$replyWindows=@(Get-ReplyWindow send_msg|Where-Object {
 @(Get-EumNodes $_|Where-Object {$_.Current.ClassName -eq 'TTntEdit.UnicodeClass' -and [EumReply]::Value($_.Current.NativeWindowHandle) -match $pattern}).Count -eq 1
})
if($replyWindows.Count -ne 1){throw 'one reply draft required'}
$nodes=Get-EumNodes $replyWindows[0]
$memo=@($nodes|Where-Object {$_.Current.ClassName -eq 'TTntMemo.UnicodeClass'}|ForEach-Object {[EumReply]::Value($_.Current.NativeWindowHandle).Trim()}|Where-Object {$_})
$sub=@($nodes|Where-Object {$_.Current.ClassName -eq 'TTntEdit.UnicodeClass'})
$ed=@($nodes|Where-Object {$_.Current.ClassName -eq 'Internet Explorer_Server'})
if($memo.Count -ne 1 -or $memo[0].TrimEnd(',') -cne $Name -or $sub.Count -ne 1 -or $ed.Count -ne 1){throw 'unverified recipient'}
$title=[EumReply]::Value($sub[0].Current.NativeWindowHandle)
$doc=[EumReply]::Body($ed[0].Current.NativeWindowHandle)
if($title -notmatch $pattern){throw 'wrong reply title'}
if(!$doc -or !$doc.body.isContentEditable -or $doc.frames.length -or $doc.body.tagName -ne 'BODY'){throw 'reply editor unavailable'}
$before=([string]$doc.body.innerText).Trim()

if(!$before){throw "original missing"}
 $parts=@($doc.body.children)
 if($parts.Count -lt 4 -or $parts[0].tagName -ne 'P' -or $parts[0].children.length -ne 1 -or $parts[0].firstChild.tagName -ne 'FONT' -or
    $parts[1].tagName -ne 'P' -or $parts[2].tagName -ne 'P' -or
    ([string]$parts[1].innerText).Trim() -or ([string]$parts[2].innerText).Trim() -or
    $parts[3].tagName -ne 'P' -or !([string]$parts[3].innerText).StartsWith('---------->')){
  throw 'existing content preserved'
 }
 $header=([string]$parts[3].innerText) -split '\r?\n'
 foreach($field in @("발신인 : $Name","발신일시 : $sentTime","제목 : $Subject")){
  if($header -cnotcontains "> $field"){throw 'original header mismatch'}
 }
 $slot=$parts[0].firstChild
 function Get-Quote {(@($doc.body.children)|Select-Object -Skip 1|ForEach-Object {$_.outerHTML}) -join ''}
 $quote=Get-Quote
 $id=$replyWindows[0].Current.NativeWindowHandle
 if($InspectOnly -or !$Content){return '{"replyVerified":true,"sent":false}'}
function Get-ReplyText($value){([string]$value).Replace("`r`n","`n").Trim()}
if((Get-ReplyText $slot.innerText) -ceq (Get-ReplyText $Content)){return '{"replyVerified":true,"reused":true,"sent":false}'}
if($existing){throw 'existing content preserved'}
if(((Get-ReplyText $slot.innerText) -and (Get-ReplyText $slot.innerText) -cne (Get-ReplyText $Content)) -or $doc.images.length){throw 'existing content preserved'}
if([EumReply]::Value($sub[0].Current.NativeWindowHandle) -cne $title){throw 'title changed'}
if(!(Get-ReplyText $slot.innerText)){$slot.innerText=$Content}
if((Get-ReplyText $slot.innerText) -cne (Get-ReplyText $Content) -or (Get-Quote) -cne $quote){throw 'verify reply manually'}
if($items.Count){
 Add-EumFiles $replyWindows[0] $nodes $items ([EumReply])
 if((Get-ReplyText $slot.innerText) -cne (Get-ReplyText $Content) -or (Get-Quote) -cne $quote){throw 'draft changed'}
}
$status=Get-EumAttachmentStatus $replyWindows[0] $items ([EumReply]) $memo[0] $title
@{filesSelected=$items.Count;attachmentStatus=$status;replyVerified=($status -ne 'unverified');originalPreserved=$true;draftWindow=$id;sent=$false}|ConvertTo-Json -Compress
} finally {
 if($searchHandle){
  try{
   if((Find-InboxSearch) -eq $searchHandle -and [EumReply]::Value($searchHandle) -ceq $Subject){Set-InboxQuery $searchHandle ''}
  }catch{Write-Warning 'SEARCH_RESTORE_UNVERIFIED'}
 }
 if($focus){$focus.Dispose()}
 if($hasGate){$eumGate.ReleaseMutex()}
 $eumGate.Dispose()
}
