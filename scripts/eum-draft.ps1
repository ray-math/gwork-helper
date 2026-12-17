param([Parameter(Mandatory)][string]$School,[Parameter(Mandatory)][string[]]$Name,[int]$GroupWindow,[int]$DraftWindow,[string]$OriginalText,[string[]]$Attachment,[switch]$VerifyOnly,[switch]$Discard,[Parameter(Mandatory,ValueFromPipeline)][string]$Json)
$ErrorActionPreference='Stop'
$eumGate=[Threading.Mutex]::new($false,'Local\GworkPersonal.Eum.UI')
$hasGate=$false
$focus=$null
try {
 try {$hasGate=$eumGate.WaitOne(45000)} catch [Threading.AbandonedMutexException] {$hasGate=$true}
 if(!$hasGate){throw 'EUM_BUSY_NO_ACTION'}
 $focus=& "$PSScriptRoot/eum-ui.ps1" 
$draft=($Json|ConvertFrom-Json)
if($draft.send -or $draft.submit){throw 'DRAFT_ONLY'}
$items=@()
if($draft.attachment -or $draft.attachments){
 if($Attachment -or ($draft.attachment -and $draft.attachments)){throw 'specify attachments once'}
 $Attachment=if($draft.attachments){$draft.attachments}else{$draft.attachment}
}
if($Attachment){
 $items=@(foreach($path in $Attachment){
  if([string]::IsNullOrWhiteSpace($path)){throw 'empty attachment path'}
  $entry=Get-Item -LiteralPath $path -ErrorAction Stop
  if($entry -isnot [IO.FileInfo] -or $entry.FullName -notmatch '^[A-Za-z]:\\' -or $entry.Length -lt 1 -or $entry.Extension -notmatch '^\.(xlsx?|docx?|pptx?|hwpx?|odt|pdf|csv|txt|png|jpe?g)$'){throw 'unsupported attachment'}
  $entry
 })
 if(@($items.Name|Sort-Object -Unique).Count -ne $items.Count){throw 'duplicate attachment name'}
 $file=if($items.Count -eq 1){$items[0].FullName}else{($items|ForEach-Object {'"'+$_.FullName+'"'}) -join ' '}
}
$title=[string]$draft.title
$content=[string]$draft.content
if($PSBoundParameters.ContainsKey('OriginalText') -and ![string]::Equals($content,$OriginalText,[StringComparison]::Ordinal)){throw 'ORIGINAL_TEXT_MISMATCH'}
if($DraftWindow -and $GroupWindow){throw 'choose one editor'}
$group=$Name.Count -gt 1
if(!$Name.Count -or $Name.Count -gt 30 -or (!$group -and $GroupWindow) -or @($Name|Sort-Object -Unique).Count -ne $Name.Count){throw 'recipient list invalid'}
if(!$title.Trim() -or !$content.Trim() -or $title -match '[\r\n]' -or $Name -notmatch '^[가-힣]{2,8}$' -or !$School.Trim()){throw 'draft required'}
Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes
$e=[System.Windows.Automation.AutomationElement]
$ts=[System.Windows.Automation.TreeScope]
$all=[System.Windows.Automation.Condition]::TrueCondition
$proc=Get-Process -Name ucware_m
$roots=$e::RootElement.FindAll($ts::Children, [System.Windows.Automation.PropertyCondition]::new($e::ProcessIdProperty,[int]$proc.Id))
function Get-Elements($n){$n.FindAll($ts::Descendants,$all)}
Add-Type -AssemblyName Accessibility
Add-Type -IgnoreWarnings -WarningAction SilentlyContinue -ReferencedAssemblies ([Accessibility.IAccessible].Assembly.Location) -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public class GworkMsaa {
[DllImport("user32.dll")]public static extern IntPtr GetWindow(IntPtr h,int cmd);
[DllImport("user32.dll",CharSet=CharSet.Unicode)] public static extern int GetClassName(IntPtr h,System.Text.StringBuilder s,int len);
public static void Decline(IntPtr h){
 Guid g=typeof(Accessibility.IAccessible).GUID;object o;
 Marshal.ThrowExceptionForHR(AccessibleObjectFromWindow(h,0xfffffffc,ref g,out o));
 var a=(Accessibility.IAccessible)o;
 if(a.get_accName(0)!="아니오(N)"||a.get_accRole(0).ToString()!="43")throw new Exception("unexpected button");
 a.accDoDefaultAction(0);
}
[DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int RegisterWindowMessage(string name);
[DllImport("oleacc.dll")] static extern int ObjectFromLresult(IntPtr l,ref Guid iid,IntPtr w,[MarshalAs(UnmanagedType.Interface)]out object result);
public static object Body(IntPtr h){
Guid iid=new Guid("332C4425-26CB-11D0-B483-00C04FD90119");object doc;
IntPtr r=SendMessage(h,RegisterWindowMessage("WM_HTML_GETOBJECT"),IntPtr.Zero,null);
if(r==IntPtr.Zero||ObjectFromLresult(r,ref iid,IntPtr.Zero,out doc)!=0)return null;
return doc;
}
[DllImport("user32.dll")] public static extern IntPtr GetMenu(IntPtr h);
[DllImport("user32.dll")] public static extern int GetMenuItemCount(IntPtr h);
[DllImport("user32.dll",CharSet=CharSet.Unicode)]public static extern IntPtr SendMessage(IntPtr h,int msg,IntPtr w,string l);
[DllImport("user32.dll")]public static extern bool PostMessage(IntPtr h,int msg,IntPtr w,IntPtr l);
public static string Value(IntPtr h){
Guid g=typeof(Accessibility.IAccessible).GUID;object o;
if(AccessibleObjectFromWindow(h,0xfffffffc,ref g,out o)!=0)throw new Exception("control unavailable");
return ((Accessibility.IAccessible)o).get_accValue(0)??"";}
[DllImport("oleacc.dll")] public static extern int AccessibleObjectFromWindow(IntPtr h, uint id,ref Guid iid, [MarshalAs(UnmanagedType.Interface)] out object obj);

}
'@

function Get-EumWindow($class){
 $e::RootElement.FindAll($ts::Children,[System.Windows.Automation.PropertyCondition]::new($e::ProcessIdProperty,[int]$proc.Id))|Where-Object {$_.Current.ClassName -eq $class}
}
function Wait-EumWindow($class){
 for($i=0;$i -lt 70;$i++){
  $found=@(Get-EumWindow $class|Where-Object {$_.Current.NativeWindowHandle -notin $before})
  if($found.Count -eq 1){if($class -ne '#32768'){$focus.Restore()};return $found[0]}
  Start-Sleep -Milliseconds 65
 }
 throw "window unavailable: $class"
}
$before=@($roots|ForEach-Object {$_.Current.NativeWindowHandle})
if($roots|Where-Object {$_.Current.ClassName -in 'TFM_ucw_msgbox.UnicodeClass','#32770'}){throw 'EUM_DIALOG_ACTIVE'}
 $new=@(Get-EumWindow 'TFM_ucw_send_msg.UnicodeClass'|Where-Object {
  if($DraftWindow -and $_.Current.NativeWindowHandle -ne $DraftWindow){return $false}
  @(Get-Elements $_|Where-Object {$_.Current.ClassName -eq 'TTntEdit.UnicodeClass' -and $_.Current.Name -ceq $title}).Count -eq 1
 })
$reuse=$new.Count -gt 0
if($DraftWindow -and !$reuse){throw 'DRAFT_CHANGED_OR_CLOSED'}
if($reuse -and $Discard -and !$DraftWindow){throw 'SPECIFY_VERIFIED_DRAFT_WINDOW'}
if($Discard -and ($VerifyOnly -or $group)){throw 'individual discard only'}
$open=!$VerifyOnly -and !$reuse -and !$GroupWindow
if($Attachment -and $GroupWindow){throw 'group attachment unavailable'}
if($open -and (Get-EumWindow '#32768')){throw 'menu busy'}
foreach($person in $Name){$null=& "$PSScriptRoot/eum-school.ps1" -School $School -Name $person -OpenMenu:($open -and !$group) -Selected:$group}
if($group -and $open){
 $null=& "$PSScriptRoot/eum-school.ps1" -School $School -Name $Name[0] -Selected -OpenMenu
}
if($GroupWindow){
 $new=@(Get-EumWindow 'TFM_ucw_send_msg.UnicodeClass'|Where-Object {$_.Current.NativeWindowHandle -eq $GroupWindow})
}
if($open){
$popup=Wait-EumWindow '#32768'
$hw=$popup.Current.NativeWindowHandle
$m=[GworkMsaa]::SendMessage($hw,0x1e1,0,$null)
if([GworkMsaa]::GetMenuItemCount($m) -ne 12){throw 'menu changed'}
$null=[GworkMsaa]::PostMessage($hw,0x102,109,1)
$new=@(Wait-EumWindow 'TFM_ucw_send_msg.UnicodeClass')
}
if($new.Count -ne 1){throw 'ambiguous draft'}
$timer=[Diagnostics.Stopwatch]::StartNew()
do{
$nodes=Get-Elements $new[0]
$memo=@($nodes|Where-Object {$_.Current.ClassName -eq 'TTntMemo.UnicodeClass'}|ForEach-Object {[GworkMsaa]::Value($_.Current.NativeWindowHandle).Trim()}|Where-Object {$_})
$ed=@($nodes|Where-Object {$_.Current.ClassName -eq 'Internet Explorer_Server'})
$sub=@($nodes|Where-Object {$_.Current.ClassName -eq 'TTntEdit.UnicodeClass'})
 if($ed.Count -eq 1 -and $sub.Count -eq 1 -and $memo.Count -eq 1){
  $doc=[GworkMsaa]::Body($ed[0].Current.NativeWindowHandle)
  if($doc -and $doc.body.isContentEditable){break}
 }
 if($timer.ElapsedMilliseconds -gt 4500){throw 'editor unavailable'}
 Start-Sleep -Milliseconds 80
}while($true)
if((($memo[0].TrimEnd(',').Split(',')|Sort-Object) -join ',') -cne (($Name|Sort-Object) -join ',')){throw 'recipient changed'}
$body=$doc.body
$h=$sub[0].Current.NativeWindowHandle
if(!$VerifyOnly -and !$reuse){
 if(!$body.isContentEditable -or $body.tagName -ne 'BODY' -or ([string]$body.innerText).Trim() -or $doc.frames.length -ne 0 -or $doc.images.length -or [GworkMsaa]::Value($h)){throw 'editor not empty'}
 if([GworkMsaa]::SendMessage($h,12,0,$title) -ne 1){throw 'title unavailable'}
 $body.innerText=$content

}
if([GworkMsaa]::Value($h) -cne $title -or ![string]::Equals(([string]$body.innerText).Replace("`r`n","`n"),$content.Replace("`r`n","`n"),[StringComparison]::Ordinal)){throw 'check draft'}
$hwnd=$new[0].Current.NativeWindowHandle
$receipt=Join-Path ([IO.Path]::GetTempPath()) "gwork-eum-$($proc.Id)-$($proc.StartTime.Ticks)-$hwnd.txt"
$identity=ConvertTo-Json -InputObject @($env:CODEX_THREAD_ID,$h,$title,$content,$memo[0],@($items|ForEach-Object {$_.FullName;$_.Length;$_.LastWriteTimeUtc.Ticks})) -Compress -Depth 4
$hasher=[Security.Cryptography.SHA256]::Create()
try{$stamp=[BitConverter]::ToString($hasher.ComputeHash([Text.Encoding]::UTF8.GetBytes($identity))).Replace('-','')}finally{$hasher.Dispose()}
if($reuse){
 if(Test-Path -LiteralPath $receipt){
  if([IO.File]::ReadAllText($receipt) -cne $stamp){throw 'DRAFT_SESSION_OR_FILES_CHANGED'}
 }elseif($Attachment){throw 'ATTACHMENTS_NOT_VERIFIABLE'}
}
if($Attachment -and !$reuse){
 if($VerifyOnly -or (Get-EumWindow '#32770')){throw 'file dialog busy'}
 $chat=@($nodes|Where-Object {$_.Current.ClassName -eq 'TOnUniChatView' -and !$_.Current.IsOffscreen})
 if($chat.Count -ne 1){throw 'attachment panel unavailable'}
 $r=$chat[0].Current.BoundingRectangle
 if($r.Width -lt 140 -or $r.Height -lt 42){throw 'attachment panel hidden'}
 $pos=([int]($r.Height/2) -shl 16) -bor [int]($r.Width/2)
 foreach($msg in 512,513,514){$null=[GworkMsaa]::PostMessage($chat[0].Current.NativeWindowHandle,$msg,[int]($msg -eq 513),$pos)}
 $dialog=Wait-EumWindow '#32770'
 Start-Sleep -Milliseconds 240
 if($dialog.Current.Name -ne '열기' -or $new[0].Current.IsEnabled){throw 'file dialog not modal'}
 $dn=Get-Elements $dialog
$f=@($dn|Where-Object {$_.Current.AutomationId -eq '1148' -and $_.Current.ClassName -eq 'Edit'})
$btn=@($dn|Where-Object {$_.Current.AutomationId -eq '1' -and $_.Current.Name -eq '열기(O)'})
if($f.Count -ne 1 -or $btn.Count -ne 1){throw 'file controls'}
$fh=$f[0].Current.NativeWindowHandle
if([GworkMsaa]::Value($fh) -or [GworkMsaa]::SendMessage($fh,12,0,$file) -ne 1 -or [GworkMsaa]::Value($fh) -cne $file){throw 'file changed'}
$null=[GworkMsaa]::PostMessage($btn[0].Current.NativeWindowHandle,245,0,0)
$focus.Restore()
 Start-Sleep -Milliseconds 150

 for($tick=0;$tick -lt 25 -and !$new[0].Current.IsEnabled;$tick++){Start-Sleep -Milliseconds 100}
 if(!$new[0].Current.IsEnabled -or (Get-EumWindow '#32770') -or (Get-EumWindow 'TFM_ucw_msgbox.UnicodeClass')){throw 'file selection unresolved'}
}
if(!$reuse -and !$VerifyOnly -and !$Discard){[IO.File]::WriteAllText($receipt,$stamp)}
if($Discard){
 if(Get-EumWindow 'TFM_ucw_msgbox.UnicodeClass'){throw 'other dialog'}
 $hw=$new[0].Current.NativeWindowHandle
 $null=[GworkMsaa]::PostMessage($hw,16,0,0)
 $box=Wait-EumWindow 'TFM_ucw_msgbox.UnicodeClass'
 $bh=$box.Current.NativeWindowHandle
 $parts=Get-Elements $box
 $no=@($parts|Where-Object {$_.Current.Name -eq '아니오(N)'})
 $yes=@($parts|Where-Object {$_.Current.Name -eq '예(Y)'})
 $owner=[GworkMsaa]::GetWindow($bh,4)
 $cls=[System.Text.StringBuilder]::new(80)
 $null=[GworkMsaa]::GetClassName($owner,$cls,80)
 $single=@(Get-EumWindow 'TFM_ucw_send_msg.UnicodeClass')
 $appModal=$cls.ToString() -eq 'TApplication' -and @($single|Where-Object {$_.Current.NativeWindowHandle -eq $hw -and !$_.Current.IsEnabled}).Count -eq 1 -and $bh -notin $before -and [GworkMsaa]::Value($h) -ceq $title
 if($no.Count -ne 1 -or $yes.Count -ne 1 -or ($owner -ne $hw -and !$appModal)){throw "unverified dialog owner=$([GworkMsaa]::GetWindow($bh,4)) source=$hw"}
 [GworkMsaa]::Decline($no[0].Current.NativeWindowHandle)
 for($i=0;$i -lt 25;$i++){
  if(!(Get-EumWindow 'TFM_ucw_send_msg.UnicodeClass'|Where-Object {$_.Current.NativeWindowHandle -eq $hw})){[IO.File]::Delete($receipt);return '{"closed":true,"saved":false,"sent":false}'}
  Start-Sleep -Milliseconds 80
 }
 throw 'close not verified'
}
@{verified=$true;window=$hwnd;reused=$reuse;fileSelected=[bool]$Attachment;fileCount=$items.Count;schoolChecked=$true;sent=$false}|ConvertTo-Json -Compress
} finally {
 if($focus){$focus.Dispose()}
 if($hasGate){$eumGate.ReleaseMutex()}
 $eumGate.Dispose()
}
