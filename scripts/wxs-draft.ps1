using namespace System.Windows.Automation
param([int]$EditorId,[string]$Title='표준서식(결재4인,협조4인)',[switch]$Details,[ValidateSet('Inspect','Verify','Benchmark','Import','Save','Dialogs','Choose','SkipRestore','ConfirmClose','Success','Confirm','Expand','Directory','AddOffice','ApplyOffice','Seal','SaveTest','ConfirmTest','AutoTest','AutoReset','AutoNotice','Recipient','Rewrite','Info','SetTitle','ReadSettings','OpenTaskCard','SelectTaskCard','SetDisclosure','VerifySettings','FileControls','Attach','ChooseFiles','VerifyFiles')][string]$Action='Inspect',[string]$Path,[string]$SourceTitle,[string]$Recipient,[string]$Node,[string]$ExpectedTitle)
$ErrorActionPreference='Stop'
# The native close prompt needs no MSHTML worker.
if($Action -eq 'ConfirmClose'){
 if(!$EditorId){throw 'WXS_PID_REQUIRED'}
 $result=& ./scripts/wxs-close.ps1 -EditorId $EditorId -WaitMs 400
 if(!$result){throw 'WXS_CLOSE_NOT_PRESENT'}
 $result
 return
}
# MSHTML dispatch requires Windows PowerShell. Forward only bound values as data.
if ($PSVersionTable.PSEdition -eq 'Core') {
 $opts=@{}
 foreach($key in $PSBoundParameters.Keys){$opts[$key]=$PSBoundParameters[$key]}
 $opts['Details']=[bool]$Details
 $worker={
   param($source,$paramsJson)
   $ProgressPreference='SilentlyContinue'
   $ErrorActionPreference='Stop'
   $values=@{}
   ($paramsJson | ConvertFrom-Json).PSObject.Properties | ForEach-Object {$values[$_.Name]=$_.Value}
   & ([scriptblock]::Create([IO.File]::ReadAllText($source))) @values
 }
 $shell=Join-Path $env:WINDIR 'System32\WindowsPowerShell\v1.0\powershell.exe'
 & $shell -STA -NoProfile -NonInteractive -OutputFormat Text -Command $worker -Args $PSCommandPath,($opts|ConvertTo-Json -Compress)
 if($LASTEXITCODE){throw 'WXS_WORKER_ERROR'}
 return
}
if($Action -ne 'Inspect' -and !$EditorId){throw 'WXS_PID_REQUIRED'}
Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes
$exe=Join-Path ${env:ProgramFiles(x86)} 'kedu\WXSClient.exe'
$apps=@(Get-Process WXSClient | Where-Object {$_.Path -eq $exe -and (!$EditorId -or $_.Id -eq $EditorId) -and $_.MainWindowTitle -ceq $Title})
if ($apps.Count -ne 1){throw 'WXS_TARGET_UNCONFIRMED'}
$app=$apps[0]
$root=[AutomationElement]::FromHandle($app.MainWindowHandle)
if(!$root.Current.IsEnabled -and $Action -in 'Inspect','Dialogs','Success'){
 $notice=& ./scripts/wxs-close.ps1 -EditorId $app.Id
 if($notice){$notice;return}
}
$timer=[Diagnostics.Stopwatch]::StartNew()
. ([scriptblock]::Create([IO.File]::ReadAllText((Resolve-Path 'scripts/wxs-locator.ps1').Path)))
. ([scriptblock]::Create([IO.File]::ReadAllText((Resolve-Path 'scripts/wxs-settings.ps1').Path)))
# Revalidate the marked copy at each transition, including modal dialogs.
function Test-ExternalCopy($page){
 if(!$EditorId -or !$SourceTitle -or !$Recipient -or $page.location.protocol -ne 'https:' -or $page.location.hostname -ne 'klef.gwe.go.kr'){return $false}
 $test='[시험용·발송금지] '+$SourceTitle
 $toggle=Get-WxsControl $page 'autoSendGian' '자동발송' AutoSend
 $fr=$page.getElementById('editor1').contentWindow.document
 if($fr.location.hostname -ne $page.location.hostname){return $false}
 $editor=$fr.getElementById('editor1').object
 return ($page.getElementById('Sj').value -ceq $test -and $editor.GetFieldText('결재제목') -ceq $test -and
    $page.getElementById('recpList').innerText.Trim() -ceq $Recipient -and $toggle -and $toggle.checked -and
    (Get-WxsControl $page 'savetmpr' '임시저장' Link) -and $editor.GetFieldText('본문').Trim())
}
function Get-VerifiedBody($file,$record) {
 $base=(Resolve-Path 'private/official-drafts').Path+'\'
 $odt=Get-Item -LiteralPath $file
 if(!$odt.FullName.StartsWith($base) -or $odt.Extension -ine '.odt' -or $odt.Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'SOURCE_REQUIRED'}
 if(!$record.attachments.Count){throw 'ATTACHMENTS_REQUIRED'}
 Add-Type -AssemblyName System.IO.Compression.FileSystem
 $zip=[IO.Compression.ZipFile]::OpenRead($odt.FullName)
 try{
  $xml=New-Object Xml.XmlDocument
  $xml.XmlResolver=$null
  $xml.Load($zip.GetEntry('content.xml').Open())
  $ps=$xml.SelectNodes("//*[local-name()='text']/*[local-name()='p'][not(.//*[local-name()='bookmark'])]")
  $result=($ps|ForEach-Object {$_.InnerText}) -join ''
  $result=$result -replace '\s+',''
  $suffix='붙임'
  $i=0
  foreach($item in $record.attachments){
   $i++
   if($record.attachments.Count -gt 1){$suffix+="$i."}
   $suffix+=($item.name+$item.quantity+'.' -replace '\s+','')
  }
  if(!$result.EndsWith($suffix+'끝.')){throw 'ODT_BODY_MISSING'}
  foreach($x in $record.attachments){if(!$x.name -or !$result.Contains(($x.name -replace '\s+',''))){throw 'ATTACHMENT_BODY_MISMATCH'}}
  return $result
 }finally{$zip.Dispose()}
}
function Get-Parts($el) {
 $el.FindAll([TreeScope]::Descendants,[Condition]::TrueCondition)
}
if($Action -in 'Choose','ChooseFiles','SkipRestore','AutoNotice','Success'){
Add-Type -ReferencedAssemblies Accessibility -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using Accessibility;
public static class NativeField {
 [DllImport("oleacc.dll")] static extern int AccessibleObjectFromWindow(IntPtr handle, uint obj, ref Guid iid, [MarshalAs(UnmanagedType.Interface)]out IAccessible acc);
 static IAccessible Field(int handle) {
   var id=typeof(IAccessible).GUID; IAccessible acc;
   Marshal.ThrowExceptionForHR(AccessibleObjectFromWindow(new IntPtr(handle),0xfffffffc,ref id,out acc));
   return acc;
 }
 public static void SetValue(int h,string val){var c=Field(h); c.set_accValue(0,val); if(c.get_accValue(0)!=val)throw new Exception("VALUE_MISMATCH");}
 public static void Invoke(int h){Field(h).accDoDefaultAction(0);}
}
'@
}
function Get-One($collection){
 if(@($collection).Count -ne 1 -or !$collection){throw 'WXS_AMBIGUOUS'}
 @($collection)[0]
}
function Get-DraftFiles($draft) {
 $odt=Get-Item -LiteralPath $draft
 if(!$odt.FullName.StartsWith((Resolve-Path 'private/official-drafts').Path+'\') -or $odt.Extension -ine '.odt' -or ($odt.Attributes -band [IO.FileAttributes]::ReparsePoint) -or ($odt.Directory.Attributes -band [IO.FileAttributes]::ReparsePoint)){throw 'BAD_DRAFT_PATH'}
 $items=@(Get-Content -Raw -Encoding utf8 -LiteralPath (Join-Path $odt.DirectoryName 'files.json') |ConvertFrom-Json|ForEach-Object {$_})
 $record=Get-Content -Raw -Encoding utf8 -LiteralPath (Join-Path $odt.DirectoryName 'draft.json')|ConvertFrom-Json
 if($items.Count -ne $record.attachments.Count -or @($items|ForEach-Object {[IO.Path]::GetFileName($_.path)}|Sort-Object -Unique).Count -ne $items.Count){throw 'INVALID_FILE_MANIFEST'}
 foreach($x in $items){
  $f=Get-Item -LiteralPath $x.path
  if($f.Attributes -band [IO.FileAttributes]::ReparsePoint -or $f.DirectoryName -ine $odt.DirectoryName -or $f.FullName -eq $odt.FullName -or $f.Extension -notin '.hwpx','.pdf','.hwp','.xlsx','.docx','.pptx','.zip','.odt' -or $f.Length -ne $x.length -or (Get-FileHash -LiteralPath $f.FullName).Hash -cne $x.sha256){throw 'UNVERIFIED_ATTACHMENT'}
  $f
 }
}
if($Action -in 'Attach','Confirm','ConfirmTest'){
# A modal prompt can block MSHTML.click(). Watch only new native prompts
# owned by this editor during the guarded action, never a desktop Save As.
$noticeRefs=@('UIAutomationClient','UIAutomationTypes','WindowsBase')
if($PSVersionTable.PSEdition -eq 'Core'){$noticeRefs+=@('System.Text.RegularExpressions','System.Threading.Thread','System.Diagnostics.TraceSource','System.ComponentModel.Primitives','System.Collections','System.Runtime.Extensions')}
Add-Type -ReferencedAssemblies $noticeRefs -TypeDefinition @'
using System;
using System.Diagnostics;
using System.Threading;
using System.Windows.Automation;
using System.Text.RegularExpressions;
using System.Runtime.InteropServices;
public static class DraftNotice {
 [DllImport("user32.dll")] static extern bool IsChild(IntPtr parent,IntPtr child);
 [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr h,uint cmd);
 [DllImport("user32.dll")] static extern bool PostMessage(IntPtr h,uint msg,IntPtr w,IntPtr l);
 public static bool Matches(string text,string action,string title) {
  string t=Regex.Replace(text,@"\s+","");
  if(Regex.IsMatch(t,@"상신|발송|결재요청|복원|경로|[\\/]"))return false;
  if(action=="remove")return Regex.IsMatch(t,@"^(선택(하신|한|된))?(첨부|붙임)(파일|문서)(을|를)?삭제하시겠습니까\?$");
  if(action!="overwrite"||String.IsNullOrWhiteSpace(title))return false;
  string name=Regex.Replace(title,@"\s+","");
  if(t=="임시보관함에이미'"+name+"'문서가있습니다.기존문서를이문서로바꾸시겠습니까?")return true;
  string msg=t.Replace(name,"").Trim('\'','"','[',']','(',')');
  return Regex.IsMatch(msg,@"^(동일한|같은|동일)?(이름|파일명|문서명|제목)?(의|으로|인)?(이미)?(임시저장(된|한)?)?(파일|문서|기안문|기안문서)?(이|가)?(이미)?(존재합니다|있습니다|저장되어있습니다|있습니다만)[.,]?(기존(파일|문서)(을|를)?)?(덮어쓰시겠습니까|덮어쓰기하시겠습니까|덮어쓰겠습니까|덮어씌우시겠습니까|덮어쓸까요|바꾸시겠습니까)\?$")
     && (t.Contains(name)||Regex.IsMatch(t,"문서명|임시저장|같은이름|동일한이름|동일파일명|동일한파일명|같은파일명|같은제목|동일한제목"));
 }
 public static Thread Watch(int hwnd,int pid,string action,string title) {
  Thread worker=new Thread(delegate(){
   Stopwatch timer=Stopwatch.StartNew();
   while(timer.ElapsedMilliseconds<5500) {
    try {
     var parent=AutomationElement.FromHandle((IntPtr)hwnd);
     if(parent.Current.ProcessId!=pid)return;
     var windows=parent.FindAll(TreeScope.Descendants,new PropertyCondition(AutomationElement.ClassNameProperty,"#32770"));
     if(windows.Count==0)windows=AutomationElement.RootElement.FindAll(TreeScope.Children,new PropertyCondition(AutomationElement.ProcessIdProperty,pid));
     foreach(AutomationElement d in windows){
      var v=d.Current;
      if(v.ProcessId!=pid||v.ClassName!="#32770"||!v.IsEnabled||v.IsOffscreen||v.NativeWindowHandle==hwnd)continue;
      IntPtr owner=GetWindow((IntPtr)v.NativeWindowHandle,4);
      if(owner!=(IntPtr)hwnd && (owner==IntPtr.Zero||GetWindow(owner,4)!=(IntPtr)hwnd)
         && !IsChild((IntPtr)hwnd,(IntPtr)v.NativeWindowHandle))continue;
      string text="";int ok=0;bool cancel=false;
      foreach(AutomationElement c in d.FindAll(TreeScope.Descendants,Condition.TrueCondition)){
       var x=c.Current;
       if(x.ClassName=="Edit")return;
       if(x.ClassName=="Static")text+=x.Name;
       if(x.ClassName=="Static"&&x.Name=="정상적으로 처리되었습니다.")return;
       if(!x.IsEnabled||x.ClassName!="Button")continue;
       if(Regex.IsMatch(x.Name,@"^(예(\(&?Y\))?|확인|덮어쓰기)$")){if(ok!=0)return;ok=x.NativeWindowHandle;}
       if(Regex.IsMatch(x.Name,@"^(아니[오요](\(&?N\))?|취소)$"))cancel=true;
      }
      if(ok!=0&&cancel&&Matches(text,action,title))PostMessage((IntPtr)ok,0xf5,IntPtr.Zero,IntPtr.Zero);
      return;
     }
    }catch{}
    Thread.Sleep(65);
   }
  });worker.IsBackground=true;worker.Start();return worker;
 }
}
'@
}
function Clear-CopyFiles($page,$count){
 $box=$page.getElementById('HSFileBox')
 if(!$box -or !$box.offsetWidth -or !$count){throw 'VISIBLE_ATTACHMENT_BOX_REQUIRED'}
 $rows=@($box.getElementsByTagName('input')|Where-Object {$_.type -eq 'checkbox' -and !$_.disabled -and $_.offsetWidth -and !$_.parentElement.getElementsByTagName('th').length})
 # Exclude the all-files toggle only if it is explicitly marked as such.
 $rows=@($rows|Where-Object {$_.parentElement.tagName -ne 'TH' -and $_.title -notmatch '전체'})
 if($rows.Count -ne $count){throw 'ATTACHMENT_ROWS_AMBIGUOUS'}
 $delete=Get-One @(foreach($tag in 'a','button','input'){
   $page.getElementsByTagName($tag)|Where-Object {
    $_.offsetWidth -and !$_.disabled -and ($tag -ne 'input' -or $_.type -eq 'button') -and
    (($_.title -replace '\s','') -eq '파일삭제' -or ($_.innerText -replace '\s','') -eq '파일삭제' -or ($_.value -replace '\s','') -eq '파일삭제')
   }
 })
 foreach($row in $rows){if(!$row.checked){$row.click()}}
 if(@($rows|Where-Object {$_.checked}).Count -ne $count){throw 'ATTACHMENT_SELECTION_CHANGED'}
 $null=[DraftNotice]::Watch($root.Current.NativeWindowHandle,$EditorId,'remove','')
 $delete.click()
 $timer=[Diagnostics.Stopwatch]::StartNew()
 do{
  if((Get-FileCount $page) -eq 0){return}
  Start-Sleep -Milliseconds 80
 }while($timer.ElapsedMilliseconds -lt 2500)
 throw 'ATTACHMENT_REMOVAL_UNVERIFIED'
}
function Get-FileCount($page){
 $head=Get-One @($page.getElementsByTagName('a')|Where-Object {$_.title -eq '결재정보'})
 if(($head.innerText -replace '\s+','') -notmatch '^결재정보(\d+)$'){throw 'FILE_COUNT_UNAVAILABLE'}
 [int]$Matches[1]
}
function Confirm-DraftFiles($page,$draft){
 $files=@(Get-DraftFiles $draft)
 if((Get-FileCount $page) -ne $files.Count){throw 'ATTACHMENT_COUNT_MISMATCH'}
 $box=$page.getElementById('HSFileBox')
 $text=[string]$box.innerText
 $pos=0
 foreach($f in $files){
  $at=$text.IndexOf($f.Name,$pos,[StringComparison]::Ordinal)
  if($at -lt 0){throw 'FILE_NAME_OR_ORDER_MISMATCH'}
  $pos=$at+$f.Name.Length
 }
}
if($Action -eq 'ChooseFiles'){
 if(!$EditorId -or $Title -notmatch '^표준서식\(결재\d+인,협조\d+인\)_?$' -or $root.Current.IsEnabled){throw 'FILE_OPEN_REQUIRED'}
 $dlg=Get-One @((Get-Parts $root)|Where-Object {$_.Current.ClassName -eq '#32770' -and $_.Current.Name -ceq '열기' -and $_.Current.IsEnabled})
 $items=@(Get-Parts $dlg)
 $null=Get-One @($items|Where-Object {$_.Current.AutomationId -eq '1136' -and $_.Current.Name -ceq '모든 파일 (*.*)'})
 $edit=Get-One @($items | Where-Object {$_.Current.ClassName -eq 'Edit' -and $_.Current.AutomationId -eq '1148'})
 $btn=Get-One @($items | Where-Object {$_.Current.ClassName -eq 'Button' -and $_.Current.AutomationId -eq '1' -and $_.Current.Name -eq '열기(O)'})
 $files=@(Get-DraftFiles $Path)
 $ticket=Join-Path (Split-Path $Path) "attach-$EditorId.json"
 $info=Get-Content -LiteralPath $ticket -Raw|ConvertFrom-Json
 if(!$files.Count -or $info.manifest -cne (Get-FileHash -LiteralPath (Join-Path (Split-Path $Path) 'files.json')).Hash -or !$btn.Current.IsEnabled -or !$edit.Current.IsEnabled -or $info.hash -cne (Get-FileHash -LiteralPath $Path).Hash -or ([DateTime]::UtcNow-[datetime]$info.at).TotalMinutes -gt 6){throw 'ATTACH_CONTEXT_REQUIRED'}
 $text=($files|ForEach-Object {'"'+$_.FullName+'"'}) -join ' '
 [NativeField]::SetValue($edit.Current.NativeWindowHandle,$text)
 [NativeField]::Invoke($btn.Current.NativeWindowHandle)
 'attachRequested=true'
 return
}
if($Action -eq 'Choose'){
 if(!$EditorId -or $Title -cne '열기' -or $root.Current.ClassName -ne '#32770'){throw 'WXS_OPEN_REQUIRED'}
 $wins=[AutomationElement]::RootElement.FindAll([TreeScope]::Children,[PropertyCondition]::new([AutomationElement]::ProcessIdProperty,$app.Id))
 $null=Get-One @($wins | Where-Object {$_.Current.Name -match '^표준서식\(결재\d+인,협조\d+인\)_?$'})
 $items=@(Get-Parts $root)
 $null=Get-One @($items | Where-Object {$_.Current.Name -eq 'ODT (*.odt)'})
 $edit=Get-One @($items | Where-Object {$_.Current.ClassName -eq 'Edit' -and $_.Current.AutomationId -eq '1148'})
 $btn=Get-One @($items | Where-Object {$_.Current.ClassName -eq 'Button' -and $_.Current.AutomationId -eq '1' -and $_.Current.Name -eq '열기(O)'})
 $file=Get-Item -LiteralPath $Path
 if($file.Extension -ine '.odt' -or !$file.FullName.StartsWith((Resolve-Path 'private/official-drafts').Path+'\')){throw 'DRAFT_FILE_REQUIRED'}
 if(!$btn.Current.IsEnabled -or !$edit.Current.IsEnabled){throw 'WXS_OPEN_DISABLED'}
 [NativeField]::SetValue($edit.Current.NativeWindowHandle,$file.FullName)
 [NativeField]::Invoke($btn.Current.NativeWindowHandle)
 "requested=true"
 return
}
if($Action -eq 'SkipRestore'){
 $dlg=Get-One @((Get-Parts $root)|Where-Object {$_.Current.Name -match '^현재 서식의 자동저장문서가 존재합니다\.[\s\S]+자동저장문서를 읽어오시겠습니까\?$' -and $_.Current.ClassName -eq 'Static'})
 $parent=[TreeWalker]::RawViewWalker.GetParent($dlg)
 $button=Get-One @((Get-Parts $parent)|Where-Object {$_.Current.ClassName -eq 'Button' -and $_.Current.Name -ceq '취소'})
 if(!$EditorId -or !$button.Current.IsEnabled){throw 'NOTICE_UNCONFIRMED'}
 [NativeField]::Invoke($button.Current.NativeWindowHandle)
 "restoreSkipped=true"
 return
}
if($Action -eq 'AutoNotice'){
 $items=@(Get-Parts $root)
 $msg=Get-One @($items|Where-Object {$_.Current.ClassName -eq 'Static' -and $_.Current.Name -match '^\(주의\) 자동발송을 설정한 경우'})
 $button=Get-One @($items|Where-Object {$_.Current.ClassName -eq 'Button'})
 if(!$EditorId -or $button.Current.Name -cne '확인' -or $msg.Current.Name -notmatch '최종 결재자가 결재 후' -or $msg.Current.Name -notmatch '회수 처리할 수 없습니다'){throw 'UNKNOWN_NOTICE'}
 [NativeField]::Invoke($button.Current.NativeWindowHandle)
 "notice=autoSend"
 return
}
if($Action -eq 'Success'){
 $items=@(Get-Parts $root)
 $null=Get-One @($items|Where-Object {$_.Current.ClassName -eq 'Static' -and $_.Current.Name.Trim() -ceq '정상적으로 처리되었습니다.'})
 $button=Get-One @($items|Where-Object {$_.Current.ClassName -eq 'Button'})
 if(!$EditorId -or $button.Current.Name -cne '확인'){throw 'UNKNOWN_NOTICE'}
 [NativeField]::Invoke($button.Current.NativeWindowHandle)
 "notice=success"
 if(!$app.HasExited){& ./scripts/wxs-close.ps1 -EditorId $app.Id -WaitMs 350}
 return
}
if($Action -eq 'Dialogs'){
 foreach($child in (Get-Parts $root)){
  if($child.Current.ClassName -in '#32770','ComboBox' -or $child.Current.AutomationId -in '1148','1'){
    "$($child.Current.ClassName) $($child.Current.Name) $($child.Current.AutomationId) $($child.Current.IsEnabled) $($child.Current.NativeWindowHandle)"
  }
 }
 $windows=[AutomationElement]::RootElement.FindAll([TreeScope]::Children,[PropertyCondition]::new([AutomationElement]::ProcessIdProperty,$app.Id))
 foreach($win in $windows){
  $v=$win.Current
  "window $($v.ClassName) $($v.Name) $($v.NativeWindowHandle) enabled=$($v.IsEnabled)"
  if($v.ClassName -ne '#32770'){continue}
  foreach($el in (Get-Parts $win)){
   $c=$el.Current
   $type=$c.ControlType.ProgrammaticName.Split('.')[-1]
   if($c.ClassName -in 'Button','Static','Edit' -and $c.AutomationId -notlike '*Search*'){"$type $($c.AutomationId) $($c.Name)"}
  }
 }
 return
}
$parts=@(Get-Parts $root)
if(!$Details -and $Action -eq 'Inspect'){"editor=$($app.Id)"}
if($Details){
"editor=$($app.Id) count=$($parts.Count) ms=$($timer.ElapsedMilliseconds)"
foreach($part in $parts){
 $c=$part.Current
 $kind=$c.ControlType.ProgrammaticName.Split('.')[-1]
 if($Details -or $c.Name -match '기안|불러|열기|저장|닫기|수신|시행|발송|정보|본문|불러오기|읽어'){
  $label=if($c.Name.Length -le 30 -and $kind -notin 'Edit','Document'){$c.Name}else{'-'}
  "$kind $($c.ClassName) $($c.AutomationId) $label $($c.IsEnabled) $(($part.GetSupportedPatterns().ProgrammaticName -replace 'PatternIdentifiers.Pattern','') -join ',')"
 }
}
}
$pane=@($parts | Where-Object {$_.Current.ClassName -eq 'Internet Explorer_Server'})
Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class WebDocument {
 [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern uint RegisterWindowMessage(string name);
 [DllImport("user32.dll")] static extern IntPtr SendMessageTimeout(IntPtr w,uint m,IntPtr a,IntPtr b,uint flags,uint timeout,out IntPtr result);
 [DllImport("oleacc.dll")] static extern int ObjectFromLresult(IntPtr result, ref Guid iid, IntPtr param,[MarshalAs(UnmanagedType.Interface)] out object doc);
 public static object Read(IntPtr handle) {
  IntPtr result; object doc; var iid=new Guid("332C4425-26CB-11D0-B483-00C04FD90119");
  if(SendMessageTimeout(handle,RegisterWindowMessage("WM_HTML_GETOBJECT"),IntPtr.Zero,IntPtr.Zero,2,1500,out result)==IntPtr.Zero)throw new TimeoutException();
  Marshal.ThrowExceptionForHR(ObjectFromLresult(result,ref iid,IntPtr.Zero,out doc));
  return doc;
 }
}
'@
if($pane.Count -ne 1){
 if($Action -eq 'SelectTaskCard'){
  if($pane.Count -ne 2 -or !$Path){throw 'TASK_PICKER_REQUIRED'}
  $request=Get-Content -Raw -Encoding UTF8 -LiteralPath (Join-Path (Split-Path $Path) 'draft.json') | ConvertFrom-Json
  Assert-WxsRequest $request
  $picker=$null
  $main=$null
  foreach($part in $pane){
   $view=[WebDocument]::Read([IntPtr]$part.Current.NativeWindowHandle)
   if($view.location.protocol -ne 'https:' -or $view.location.hostname -ne 'klef.gwe.go.kr'){throw 'WXS_WRONG_ORIGIN'}
   if($view.location.pathname -ceq '/keris_ui/taskChoiseTaskNexacroRP.do'){$picker=$view}
   elseif($view.getElementById('Sj').tagName -eq 'INPUT'){$main=$view}
  }
  if(!$main -or !$picker){throw 'TASK_PICKER_REQUIRED'}
  if(!$request.title -or $main.getElementById('Sj').value -cne $request.title -or
     $main.getElementById('recpList').innerText.Trim() -cne $request.recipient -or $main.getElementById('Sj').readOnly){throw 'WXS_DRAFT_MISMATCH'}
  Select-WxsTaskCard $picker $request.taskCard
  'cardSelectionRequested=true'
  return
 }
 if($Action -in 'ReadSettings','OpenTaskCard','SetDisclosure','VerifySettings'){throw 'WXS_DIALOG_PENDING'}
 if($Action -in 'Verify','Benchmark'){throw 'WXS_DIALOG_PENDING'}
 foreach($p in $pane){
 $dialog=[WebDocument]::Read([IntPtr]$p.Current.NativeWindowHandle)
 if($dialog.location.protocol -ne 'https:' -or $dialog.location.hostname -ne 'klef.gwe.go.kr'){throw 'WXS_WRONG_ORIGIN'}
 "dialog=$($dialog.title)"
 if($dialog.location.hostname -eq 'klef.gwe.go.kr' -and $dialog.title -eq '수신자지정'){
  if($Action -ne 'Inspect'){
   $main=Get-One @($pane|Where-Object {$_.Current.NativeWindowHandle -ne $p.Current.NativeWindowHandle})
   $owner=[WebDocument]::Read([IntPtr]$main.Current.NativeWindowHandle)
   if(!$EditorId -or !$SourceTitle -or $owner.location.hostname -ne 'klef.gwe.go.kr' -or $owner.getElementById('Sj').value -cne ('[시험용·발송금지] '+$SourceTitle)){throw 'TEST_COPY_REQUIRED'}
  }
  if($Action -eq 'Directory'){ $dialog.getElementById('RecpOrgTree-tab').click(); return }
  $links=@($dialog.getElementsByTagName('a')|Where-Object {$_.offsetWidth -gt 0})
  if($Action -eq 'Expand'){
   $branch=Get-One @($links|Where-Object {$_.innerText -ceq $Node})
   $expand=Get-One @($branch.parentElement.children|Where-Object {$_.tagName -eq 'A' -and $_.title -eq '펼치기'})
   $expand.click()
   return
  }
  $choices=$dialog.getElementById('IDC_HDUAGENT_RECVDEPT')
  if($Action -eq 'AddOffice'){
   if(!$Node -or $choices.options.length -or !$Recipient -or $Node -notmatch ' ' ){throw 'OFFICE_MISMATCH'}
   $boxes=@($dialog.getElementsByTagName('input')|Where-Object {$_.type -eq 'checkbox' -and $_.offsetWidth})
   $box=Get-One @($boxes|Where-Object {$_.title -ceq $Node -and $_.className -eq 'Treecheckbox'})
   if(@($boxes|Where-Object {$_.checked}).Count){throw 'ALREADY_CHECKED'}
   $box.click()
   if(!$box.checked -or @($boxes|Where-Object {$_.checked}).Count -ne 1){throw 'CHECK_AMBIGUOUS'}
   $add=Get-One @($dialog.getElementsByTagName('img')|Where-Object {$_.alt -eq '수신자 추가' -and $_.offsetWidth})
   $add.click()
  }
  "selected=$($choices.options.length) $($choices.innerText)"
  if($Action -eq 'ApplyOffice'){
   if(!$Recipient -or $choices.options.length -ne 1 -or ($choices.innerText -replace '\s+','') -cne $Recipient){throw 'RECIPIENT_MISMATCH'}
   $apply=Get-One @($links|Where-Object {$_.innerText -ceq '확인'})
   $apply.click()
   return
  }
  if($Details){$links | Where-Object {$_.innerText -and (!$Node -or $_.innerText.Contains($Node))} | Select-Object -First 15 -ExpandProperty innerText}
 }
 if($dialog.location.hostname -eq 'klef.gwe.go.kr' -and $dialog.title -like '자동발송(관인선택)*'){
  $main=Get-One @($pane|Where-Object {$_.Current.NativeWindowHandle -ne $p.Current.NativeWindowHandle})
  $owner=[WebDocument]::Read([IntPtr]$main.Current.NativeWindowHandle)
  "autoPending=$($owner.getElementById('autoSendGian').checked)"
  $radio=@($dialog.getElementsByTagName('input')|Where-Object {$_.type -eq 'radio'})
  $signature=Get-One @($dialog.getElementsByTagName('label')|Where-Object {$_.innerText -ceq '관인서명'})
  $sign=$dialog.getElementById($signature.htmlFor)
  $seals=@($radio|Where-Object {$_.name -ne $sign.name -and $_.id -match '^ocslRadio\d+$'})
  "seals=$($seals.Count) signature=$($sign.checked) ownerMatch=$(Test-ExternalCopy $owner)"
  if($Action -eq 'Seal'){
   if(!(Test-ExternalCopy $owner) -or !$sign.checked -or $sign.disabled -or $seals.Count -ne 1 -or !$seals[0].checked -or $seals[0].disabled -or $radio.Count -ne 4){throw 'SEAL_UNVERIFIED'}
   $accept=Get-One @($dialog.getElementsByTagName('a')|Where-Object {$_.innerText -ceq '확인' -and $_.offsetWidth})
   $accept.click()
   return
  }
  if($Action -eq 'AutoReset'){
   if(!$EditorId -or !$SourceTitle -or $owner.location.hostname -ne 'klef.gwe.go.kr' -or $owner.getElementById('Sj').value -cne ('[시험용·발송금지] '+$SourceTitle)){throw 'TEST_COPY_REQUIRED'}
   $cancel=Get-One @($dialog.getElementsByTagName('a')|Where-Object {$_.innerText -ceq '취소' -and $_.offsetWidth})
   $cancel.click()
   return
  }
 }
 if($dialog.location.hostname -eq 'klef.gwe.go.kr' -and $dialog.title -eq '임시저장'){
  if($Action -eq 'ConfirmTest'){
   $main=Get-One @($pane|Where-Object {$_.Current.NativeWindowHandle -ne $p.Current.NativeWindowHandle})
   $owner=[WebDocument]::Read([IntPtr]$main.Current.NativeWindowHandle)
   $name=$dialog.getElementById('svrFileNm').value
   if($Path){
    $manifest=Get-Content -Raw -Encoding UTF8 -LiteralPath (Join-Path (Split-Path $Path) 'draft.json')|ConvertFrom-Json
    if((Get-FileCount $owner) -ne $manifest.attachments.Count){throw 'ATTACHMENT_COUNT_MISMATCH'}
    if($manifest.attachments.Count){Confirm-DraftFiles $owner $Path}
   }
   if(!(Test-ExternalCopy $owner) -or $name -cne ('[시험용·발송금지] '+$SourceTitle)){throw 'EXTERNAL_SAVE_MISMATCH'}
   $save=Get-One @($dialog.getElementsByTagName('a')|Where-Object {([string]$_.innerText).Trim() -ceq '저장' -and $_.offsetWidth})
   $watcher=[DraftNotice]::Watch($root.Current.NativeWindowHandle,$EditorId,'overwrite',$name)
   $save.click()
   $watcher.Join()
   "saveConfirmed=true"
   return
  }
  if($Action -eq 'Confirm'){
   $record=Get-Content -Raw -Encoding UTF8 -LiteralPath (Join-Path (Split-Path $Path) 'draft.json')|ConvertFrom-Json
   $name=$dialog.getElementById('svrFileNm').value
   if(!$EditorId -or !$record.title -or $name -cne $record.title -or $record.recipient -cne '내부결재' -or $pane.Count -ne 2){throw 'SAVE_TITLE_MISMATCH'}
   $main=Get-One @($pane|Where-Object {$_.Current.NativeWindowHandle -ne $p.Current.NativeWindowHandle})
   $owner=[WebDocument]::Read([IntPtr]$main.Current.NativeWindowHandle)
   if($owner.location.hostname -ne 'klef.gwe.go.kr' -or $owner.getElementById('Sj').value -cne $name -or $owner.getElementById('recpList').innerText.Trim() -cne '내부결재'){throw 'SAVE_OWNER_MISMATCH'}
   if((Get-FileCount $owner) -ne $record.attachments.Count){throw 'ATTACHMENT_COUNT_MISMATCH'}
   if($record.attachments.Count){Confirm-DraftFiles $owner $Path}
   if($record.PSObject.Properties.Name -match '^(taskCard|disclosure|nonDisclosureReasons|attachmentDisclosure)$'){
    Assert-WxsSettings $record (Read-WxsSettings $owner)
   }
   $save=Get-One @($dialog.getElementsByTagName('a')|Where-Object {([string]$_.innerText).Trim() -ceq '저장' -and $_.offsetWidth -gt 0})
   $watcher=[DraftNotice]::Watch($root.Current.NativeWindowHandle,$EditorId,'overwrite',$name)
   $save.click()
   $watcher.Join()
   "saveConfirmed=true"
   return
  }
 }
 }
 return
}
$doc=[WebDocument]::Read([IntPtr]$pane[0].Current.NativeWindowHandle)
if($doc.location.protocol -ne 'https:' -or $doc.location.hostname -ne 'klef.gwe.go.kr' -or $doc.readyState -ne 'complete'){throw 'EDU_DOCUMENT_REQUIRED'}
function Element($name){$doc.getElementById($name)}
$frame=(Element 'editor1').contentWindow.document
if($frame.location.hostname -ne $doc.location.hostname){throw 'WXS_FRAME_REQUIRED'}
$hwp=$frame.getElementById('editor1').object
$subject=(Element 'Sj').value
$body=$hwp.GetFieldText('본문')
$ct=$hwp.GetFieldText('결재제목')
if($Action -eq 'SelectTaskCard'){throw 'TASK_PICKER_REQUIRED'}
if($Action -eq 'ReadSettings'){
 if(!$ExpectedTitle -or $subject -cne $ExpectedTitle -or $ct -cne $ExpectedTitle){throw 'WXS_DRAFT_MISMATCH'}
 Read-WxsSettings $doc | ConvertTo-Json -Compress
 return
}
if($Action -eq 'FileControls'){
 if(!$EditorId){throw 'EDITOR_REQUIRED'}
 foreach($t in 'a','button','input','object','iframe','span','div','table','ul','select'){
  foreach($el in $doc.getElementsByTagName($t)){
   if($el.offsetWidth -and ("$($el.id) $($el.title) $($el.className)" -match '첨부|붙임|파일|file|atch|attach|upload|추가' -or ($t -in 'a','button' -and $el.innerText -match '파일|첨부|추가|찾아보기'))){
    "$t id=$($el.id) class=$($el.className) title=$($el.title)"
   }
  }
 }
 return
}
if($Action -eq 'Benchmark'){
 $script:WxsLocatorCache=Join-Path ([IO.Path]::GetTempPath()) ([guid]::NewGuid().ToString('N'))
 [void][IO.Directory]::CreateDirectory($script:WxsLocatorCache)
 try{
  foreach($mode in 'direct','rescan','cached'){
   $times=foreach($k in 1..7){
    if($mode -eq 'rescan'){[IO.File]::Delete((Join-Path $script:WxsLocatorCache 'Link-testMissingLink.txt'))}
    $sw=[Diagnostics.Stopwatch]::StartNew()
    $key=if($mode -eq 'direct'){'savetmpr'}else{'testMissingLink'}
    $button=Get-WxsControl $doc $key '임시저장' Link
    $sw.Stop()
    if(!$button -or $button.id -cne 'savetmpr'){throw 'BENCH_BUTTON_MISMATCH'}
    $sw.Elapsed.TotalMilliseconds
   }
   "$mode medianMs=$([math]::Round(($times|Sort-Object)[3],2))"
  }
 }finally{
  $leaf=Join-Path $script:WxsLocatorCache 'Link-testMissingLink.txt'
  if([IO.File]::Exists($leaf)){[IO.File]::Delete($leaf)}
  if([IO.Directory]::Exists($script:WxsLocatorCache)){[IO.Directory]::Delete($script:WxsLocatorCache)}
 }
 return
}
if($Action -eq 'Verify'){
 $box=Get-WxsControl $doc 'autoSendGian' '자동발송' AutoSend
 $cell=if($box){$box.parentElement}else{Element 'enforceNm'}
 while($cell -and $cell.tagName -ne 'TD'){$cell=$cell.parentElement}
 if(!$cell){throw 'ENFORCEMENT_UNVERIFIED'}
 $one=@($cell.getElementsByTagName('input')|Where-Object {$_.type -eq 'checkbox'})
 $check=$null
 if($box -and $one.Count -eq 1 -and $box.id -ceq $one[0].id -and $box.checked -eq $one[0].checked){$check=[bool]$box.checked}
 if(!$ExpectedTitle -and $SourceTitle){$ExpectedTitle='[시험용·발송금지] '+$SourceTitle}
 $titleMatch=($expectedTitle -and $subject -ceq $expectedTitle -and $ct -ceq $subject)
 $recipientMatch=($Recipient -and (Element 'recpList').innerText.Trim() -ceq $Recipient)
 if(!$titleMatch -or !$recipientMatch -or $cell.innerText -notmatch '대외시행' -or !$body){throw 'VERIFY_WRONG_DOCUMENT'}
 $headers=Get-One @($doc.getElementsByTagName('a')|Where-Object {$_.title -eq '결재정보'})
 [ordered]@{editor=$EditorId;matched=$true;autoSend=$check;attachments=($headers.innerText -replace '\D','');ms=$timer.ElapsedMilliseconds}|ConvertTo-Json -Compress
 return
}
"blank=$(!$subject -and !$body -and !$ct) internal=$($hwp.GetFieldText('수신') -eq '내부결재')"
function Invoke-DraftLink($id,$caption){
 $link=Get-WxsControl $doc $id $caption Link
 if(!$link -or $link.tagName -ne 'A' -or $link.innerText.Trim() -cne $caption -or !$link.offsetWidth -or $link.disabled -or !$root.Current.IsEnabled){throw 'WXS_LINK_UNCONFIRMED'}
 $link.click()
}
if($Action -eq 'Import'){
 if(!$EditorId -or $subject -or $body -or $ct -or $Title -notmatch '^표준서식\(결재\d+인,협조\d+인\)_?$'){throw 'WXS_NOT_BLANK'}
 Invoke-DraftLink 'loaddoc' '읽어오기'
}
if($Path){
 $data=Get-Content -Raw -Encoding UTF8 -LiteralPath (Join-Path (Split-Path $Path) 'draft.json') | ConvertFrom-Json
 function Compact([string]$s){$s -replace '\s+',''}
 $matched=@($data.body | Where-Object {(Compact $body).Contains((Compact $_))}).Count
 $ref=$data.related[0]
 $d=[datetime]::ParseExact($ref.date,'yyyy-MM-dd',$null)
 $related=(Compact $body).Contains("$($ref.agency)-$($ref.number)($($d.Year).$($d.Month).$($d.Day).)")
 $internal=$hwp.GetFieldText('수신').Trim() -ceq '내부결재'
 "title=$($subject -ceq $data.title) field=$($ct.Trim() -ceq $data.title) body=$matched/$($data.body.Count) related=$related end=$($body.Trim().EndsWith('끝.')) recipient=$internal"
 $expected=Compact ("1. 관련: $($ref.agency)-$($ref.number)($($d.Year). $($d.Month). $($d.Day).) "+($data.body -join ' ')+'  끝.')
 if($data.attachments.Count){
  $expected=Get-VerifiedBody $Path $data
 }
 "exact=$((Compact $body) -ceq $expected)"
}
if($Action -in 'OpenTaskCard','SetDisclosure','VerifySettings'){
 if(!$Path -or !$data.title -or $subject -cne $data.title -or $ct -cne $data.title -or
    !$data.recipient -or (Element 'recpList').innerText.Trim() -cne $data.recipient -or
    (Compact $body) -cne $expected){throw 'WXS_DRAFT_MISMATCH'}
 Assert-WxsRequest $data
 if($Action -eq 'VerifySettings'){
  if((Get-FileCount $doc) -ne $data.attachments.Count){throw "ATTACHMENT_COUNT_MISMATCH"}
  if($data.attachments.Count){Confirm-DraftFiles $doc $Path}
  $observed=Read-WxsSettings $doc
  Assert-WxsSettings $data $observed
  $observed | ConvertTo-Json -Compress
  return
 }
 if(!$root.Current.IsEnabled -or (Element 'Sj').readOnly -or !(Get-WxsControl $doc 'savetmpr' '임시저장' Link)){throw 'EDITABLE_DRAFT_REQUIRED'}
 if($Action -eq 'OpenTaskCard'){
  if(!$data.taskCard){throw 'TASK_CARD_REQUIRED'}
  $chooser=Element 'aChooseTkcrd'
  if(!$chooser.offsetWidth -or $chooser.disabled -or $chooser.getElementsByTagName('img').item(0).title -cne '과제카드선택(새창열기)'){throw 'CARD_CONTROL_UNAVAILABLE'}
  $chooser.click()
  return
 }
 Set-WxsDisclosure $doc $data | ConvertTo-Json -Compress
 return
}
if($Action -eq 'Info'){
 $tab=Get-One @($doc.getElementsByTagName('a') | Where-Object {$_.title -ceq '결재정보' -and $_.offsetWidth -gt 0})
 $tab.click()
}
if($Action -eq 'SetTitle'){
 if(!$EditorId -or !$data.title -or $subject -or $ct -or !$related -or !$internal -or $matched -ne $data.body.Count){throw 'SUBJECT_MISMATCH'}
 $inputTitle=Element 'Sj'
 if(!$inputTitle.offsetWidth -or $inputTitle.readOnly -or $inputTitle.disabled -or $inputTitle.type -ne 'text'){throw 'TITLE_NOT_EDITABLE'}
 $inputTitle.value=$data.title
 [void]$inputTitle.fireEvent('onchange')
 [void]$inputTitle.fireEvent('onblur')
}
"attach headers="+(($doc.getElementsByTagName('a')|Where-Object {$_.title -eq '결재정보'}).innerText)
if($SourceTitle){
 "titleMatch=$($subject -ceq ('[시험용·발송금지] '+$SourceTitle) -and $ct -ceq $subject) verifiedAutoCopy=$(Test-ExternalCopy $doc)"
}
if($Action -eq 'SaveTest'){
 if($Path){
  if((Get-FileCount $doc) -ne $data.attachments.Count){throw 'ATTACHMENT_COUNT_MISMATCH'}
  if($data.attachments.Count){Confirm-DraftFiles $doc $Path}
 }
 if(!(Test-ExternalCopy $doc)){throw 'EXTERNAL_NOT_VERIFIED'}
 Invoke-DraftLink 'savetmpr' '임시저장'
 "saveRequested=true"
 return
}
if($Action -in 'Attach','VerifyFiles'){
 $recipientText=(Element 'recpList').innerText.Trim()
 $ok=($internal -and $data.recipient -ceq '내부결재' -and $recipientText -ceq '내부결재') -or
     (!$internal -and $Recipient -and $recipientText -ceq $Recipient -and $data.recipient -ceq $Recipient)
 if(!$EditorId -or !$ok -or !$data.title -or $subject -cne $data.title -or $ct -cne $data.title -or (Compact $body) -cne $expected){throw 'DRAFT_REQUIRED'}
 $files=@(Get-DraftFiles $Path)
 if($Action -eq 'VerifyFiles'){
  Confirm-DraftFiles $doc $Path
  "attachmentsVerified=$($files.Count)"
  return
 }
 if(!$root.Current.IsEnabled -or $Title -notmatch '^표준서식\(결재\d+인,협조\d+인\)_?$' -or (Element 'Sj').readOnly -or !(Get-WxsControl $doc 'savetmpr' '임시저장' Link)){throw 'EDITABLE_DRAFT_REQUIRED'}
 $count=Get-FileCount $doc
 $link=Element 'btnAttAdd'
 if($files.Count -and (!$link.offsetWidth -or $link.title -cne '파일추가(새창열기)' -or $link.disabled)){throw 'FILE_ADD_UNAVAILABLE'}
 if($count){
  if(!$SourceTitle -or $Title -ceq $SourceTitle){throw 'REWRITE_COPY_REQUIRED'}
  Clear-CopyFiles $doc $count
 }
 if(!$files.Count){'attachmentsVerified=0';return}
 if((Get-FileCount $doc) -ne 0){throw 'FILE_ADD_UNAVAILABLE'}
 @{at=[datetime]::UtcNow.ToString('o');hash=(Get-FileHash -LiteralPath $Path).Hash;manifest=(Get-FileHash -LiteralPath (Join-Path (Split-Path $Path) 'files.json')).Hash}|ConvertTo-Json|Set-Content -LiteralPath (Join-Path (Split-Path $Path) "attach-$EditorId.json") -Encoding UTF8
 (Element 'btnAttAdd').click()
 return
}
if($Action -eq 'Save'){
 $count=Get-One @($doc.getElementsByTagName('a')|Where-Object {$_.title -eq '결재정보'})
 if(!$EditorId -or !$data.title -or $subject -cne $data.title -or $ct -cne $data.title -or !$internal -or $data.recipient -cne '내부결재' -or (Element 'recpList').innerText.Trim() -cne '내부결재' -or (Compact $count.innerText) -ne ('결재정보'+$data.attachments.Count) -or (Compact $body) -cne $expected){throw 'WXS_DRAFT_MISMATCH'}
 if($data.attachments.Count){Confirm-DraftFiles $doc $Path}
 if($data.PSObject.Properties.Name -match '^(taskCard|disclosure|nonDisclosureReasons|attachmentDisclosure)$'){
  Assert-WxsSettings $data (Read-WxsSettings $doc)
 }
 Invoke-DraftLink 'savetmpr' '임시저장'
 "saveRequested=true"
}
if($Action -eq 'Rewrite'){
 if(!$EditorId -or $subject -cne $Title -or $ct -cne $Title -or (Element 'enforceNm').innerText.Trim() -ne '대외시행' -or !(Element 'recpList').innerText.Trim()){throw 'ORIGINAL_UNCONFIRMED'}
 Invoke-DraftLink 'bntRewrt' '재작성'
}
if($Action -eq 'Recipient'){
 if(!$EditorId -or !$SourceTitle -or $subject -cne $SourceTitle -or $ct -cne $subject -or !$body -or $Title -ceq $SourceTitle -or !(Get-WxsControl $doc 'savetmpr' '임시저장' Link) -or (Element 'Sj').readOnly -or (Element 'recpList').innerText.Trim() -ne '내부결재'){throw 'COPY_REQUIRED'}
 $testTitle='[시험용·발송금지] '+$SourceTitle
 $field=Element 'Sj'
 $field.value=$testTitle
 [void]$field.fireEvent('onchange')
 [void]$field.fireEvent('onblur')
 if($field.value -cne $testTitle -or $hwp.GetFieldText('결재제목') -cne $testTitle){throw 'COPY_LABEL_REQUIRED'}
 Invoke-DraftLink 'btnRcverAppn' '수신자지정'
}
$toggle=Get-WxsControl $doc 'autoSendGian' '자동발송' AutoSend
if($toggle){
 $mode=(Element 'enforceNm').innerText
 $recipientMatched=($Recipient -and (Element 'recpList').innerText.Trim() -ceq $Recipient)
 "external=$($mode -match '대외시행') recipientMatch=$recipientMatched autoSend=$($toggle.checked)"
 if($Action -in 'AutoTest','AutoReset'){
  if(!$EditorId -or !$SourceTitle -or !$recipientMatched -or $mode -notmatch '대외시행\s+자동발송' -or $subject -cne ('[시험용·발송금지] '+$SourceTitle) -or $ct -cne $subject -or $toggle.disabled -or $toggle.type -ne 'checkbox' -or !(Get-WxsControl $doc 'savetmpr' '임시저장' Link) -or !$root.Current.IsEnabled){throw 'TEST_ONLY'}
  if($toggle.checked -ne ($Action -eq 'AutoTest')){$toggle.click()}
  "checkedAfter=$($toggle.checked)"
 }
}
if($Details -and $Action -eq 'Inspect' -and $Path -and $body -and $matched -eq $data.body.Count -and $subject -ceq $data.title -and $root.Current.IsEnabled){
 if($hwp.MoveToField('본문',$true,$true,$false)){
  [void]$hwp.Run('MoveRight')
  for($para=0;$para -le $data.body.Count;$para++){
   if($para -gt 0){[void]$hwp.Run('MoveParaEnd'); [void]$hwp.Run('MoveRight')}
   $props=@()
  foreach($shapeName in 'CharShape','ParagraphShape'){
   $reader=$hwp.CreateAction($shapeName)
   $shape=$reader.CreateSet()
   [void]$reader.GetDefault($shape)
   foreach($key in 'FaceNameHangul','Height','LineSpacing','LineSpacingType','Indentation'){
    if($shape.ItemExist($key)){$props+=$shape.Item($key)}
   }
  }
   "paragraph=$para "+($props -join ',')
  }
  [void]$hwp.MoveToField('본문',$true,$true,$false)
 }
}
