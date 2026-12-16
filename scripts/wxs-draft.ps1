using namespace System.Windows.Automation
param([int]$EditorId,[string]$Title='표준서식(결재4인,협조4인)',[switch]$Details,[ValidateSet('Inspect','Verify','Benchmark','Import','Save','Dialogs','Choose','SkipRestore','CancelClose','Success','Confirm','Expand','Directory','AddOffice','ApplyOffice','Seal','SaveTest','ConfirmTest','AutoTest','AutoReset','AutoNotice','Recipient','Rewrite','Info','SetTitle')][string]$Action='Inspect',[string]$Path,[string]$SourceTitle,[string]$Recipient,[string]$Node,[string]$ExpectedTitle)
$ErrorActionPreference='Stop'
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
$timer=[Diagnostics.Stopwatch]::StartNew()
. ([scriptblock]::Create([IO.File]::ReadAllText((Resolve-Path 'scripts/wxs-locator.ps1').Path)))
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
function Get-Parts($el) {
 $el.FindAll([TreeScope]::Descendants,[Condition]::TrueCondition)
}
if($Action -in 'Choose','SkipRestore','CancelClose','AutoNotice','Success'){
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
if($Action -eq 'Choose'){
 if(!$EditorId -or $Title -cne '열기' -or $root.Current.ClassName -ne '#32770'){throw 'WXS_OPEN_REQUIRED'}
 $wins=[AutomationElement]::RootElement.FindAll([TreeScope]::Children,[PropertyCondition]::new([AutomationElement]::ProcessIdProperty,$app.Id))
 $null=Get-One @($wins | Where-Object {$_.Current.Name -match '^표준서식\(결재\d+인,협조\d+인\)$'})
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
if($Action -eq 'CancelClose'){
 $items=@(Get-Parts $root)
 $null=Get-One @($items|Where-Object {$_.Current.ClassName -eq 'Static' -and $_.Current.Name -ceq '열려있는 기안/결재기를 닫습니다.'})
 $button=Get-One @($items|Where-Object {$_.Current.ClassName -eq 'Button' -and $_.Current.Name -ceq '취소'})
 if(!$EditorId){throw 'UNKNOWN_NOTICE'}
 [NativeField]::Invoke($button.Current.NativeWindowHandle)
 "closeCancelled=true"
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
 return
}
if($Action -eq 'Dialogs'){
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
   if(!(Test-ExternalCopy $owner) -or $name -cne ('[시험용·발송금지] '+$SourceTitle)){throw 'EXTERNAL_SAVE_MISMATCH'}
   $save=Get-One @($dialog.getElementsByTagName('a')|Where-Object {([string]$_.innerText).Trim() -ceq '저장' -and $_.offsetWidth})
   $save.click()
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
   $save=Get-One @($dialog.getElementsByTagName('a')|Where-Object {([string]$_.innerText).Trim() -ceq '저장' -and $_.offsetWidth -gt 0})
   $save.click()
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
 if(!$EditorId -or $subject -or $body -or $ct -or $Title -notmatch '^표준서식\(결재\d+인,협조\d+인\)$'){throw 'WXS_NOT_BLANK'}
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
 "exact=$((Compact $body) -ceq $expected)"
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
 if(!(Test-ExternalCopy $doc)){throw 'EXTERNAL_NOT_VERIFIED'}
 Invoke-DraftLink 'savetmpr' '임시저장'
 "saveRequested=true"
 return
}
if($Action -eq 'Save'){
 $count=Get-One @($doc.getElementsByTagName('a')|Where-Object {$_.title -eq '결재정보'})
 if(!$EditorId -or !$data.title -or $subject -cne $data.title -or $ct -cne $data.title -or !$internal -or $data.recipient -cne '내부결재' -or (Element 'recpList').innerText.Trim() -cne '내부결재' -or $data.attachments.Count -ne 0 -or (Compact $count.innerText) -ne '결재정보0' -or (Compact $body) -cne $expected){throw 'WXS_DRAFT_MISMATCH'}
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
