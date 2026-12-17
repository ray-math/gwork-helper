using namespace System.Windows.Automation
param([int]$EditorId,[int]$WaitMs=0,[string]$ExcludeIds='')
$ErrorActionPreference='Stop'
Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes
$exe=Join-Path ${env:ProgramFiles(x86)} 'kedu\WXSClient.exe'
$skip=$ExcludeIds.Split(',')
function Test-CloseNotice($texts,$buttons){
 if($texts.Count -ne 1 -or ($texts[0] -replace '\s+','') -cnotmatch '^열려있는기안/결재기를닫습니다\.?$'){return $false}
 return $buttons.Count -eq 2 -and $buttons -ccontains '1:확인' -and $buttons -ccontains '2:취소'
}
function Test-CloseFailure($texts,$buttons){
 return $texts.Count -eq 1 -and $buttons.Count -eq 1 -and $buttons[0] -ceq '2:확인' -and
  ($texts[0] -replace '\s+','') -ceq '열려있는기안/결재기닫기에실패하였습니다.실행중인기안/결재기를종료후,다시실행하여주시기바랍니다.'
}
function Find-CloseButton($dialog){
 $v=$dialog.Current
 if($v.ClassName -ne '#32770' -or !$v.IsEnabled -or $v.IsOffscreen){return}
 $texts=@();$buttons=@();$ok=$null
 foreach($child in $dialog.FindAll([TreeScope]::Children,[Condition]::TrueCondition)){
  $x=$child.Current
  if($x.ProcessId -ne $v.ProcessId -or $x.ClassName -eq 'Edit'){return}
  if($x.ClassName -eq 'Static' -and $x.Name.Trim()){$texts+=$x.Name}
  if($x.ClassName -eq 'Button'){
   $buttons+="$($x.AutomationId):$($x.Name)"
   if($x.Name -ceq '확인' -and $x.IsEnabled -and !$x.IsOffscreen){$ok=$x.NativeWindowHandle}
  }
 }
 if($ok -and (Test-CloseNotice $texts $buttons)){return $ok}
 if($ok -and (Test-CloseFailure $texts $buttons)){return -$ok}
}
if(!$EditorId -and !$ExcludeIds){throw 'WXS_PID_REQUIRED'}
$timer=[Diagnostics.Stopwatch]::StartNew()
$accepted=$false
:scan do{
 $apps=@(Get-Process WXSClient -ErrorAction SilentlyContinue|Where-Object {
  (!$EditorId -or $_.Id -eq $EditorId) -and "$($_.Id)" -notin $skip -and $_.Path -eq $exe -and $_.MainWindowHandle
 })
 if(!$EditorId -and $apps.Count -gt 1){throw 'WXS_AMBIGUOUS'}
 foreach($app in $apps){
  $root=[AutomationElement]::FromHandle($app.MainWindowHandle)
  if(!$EditorId -and $env:NEIS_DOC_TITLE -and $app.MainWindowTitle -cne $env:NEIS_DOC_TITLE -and $app.MainWindowTitle -notmatch '^_+$'){continue}
  if(!$root -or $root.Current.ProcessId -ne $app.Id -or $root.Current.IsEnabled){continue}
  $dialogs=$root.FindAll([TreeScope]::Descendants,[PropertyCondition]::new([AutomationElement]::ClassNameProperty,'#32770'))
  foreach($dialog in $dialogs){
   $ok=Find-CloseButton $dialog
   if(!$ok){continue}
   if(!('WxsCloseButton' -as [type])){
    Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class WxsCloseButton {
 [DllImport("user32.dll")] static extern bool PostMessage(IntPtr h,int msg,IntPtr w,IntPtr l);
 [DllImport("user32.dll")] static extern IntPtr GetDlgItem(IntPtr h,int id);
 [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr h);
 public static bool Accept(IntPtr dialog,IntPtr button,int id){
  return GetDlgItem(dialog,id)==button && PostMessage(button,245,IntPtr.Zero,IntPtr.Zero);
 }
}
'@
   }
   if($accepted -and $ok -gt 0){throw 'WXS_CLOSE_REPEATED'}
   $buttonId=if($ok -lt 0){2}else{1}
   $h=$dialog.Current.NativeWindowHandle
   if($dialog.Current.ProcessId -ne $app.Id -or (Find-CloseButton $dialog) -ne $ok -or ![WxsCloseButton]::Accept($h,[Math]::Abs($ok),$buttonId)){throw 'WXS_CLOSE_CHANGED'}
   for($i=0;$i -lt 50;$i++){
    if(![WxsCloseButton]::IsWindow($h)){
     if($ok -lt 0){return 'WXS_CLOSE_FAILED'}
     $accepted=$true
     $EditorId=$app.Id
     $WaitMs=$timer.ElapsedMilliseconds+350
     continue scan
    }
    Start-Sleep -Milliseconds 25
   }
   throw 'WXS_CLOSE_UNCONFIRMED'
  }
 }
 if($timer.ElapsedMilliseconds -ge $WaitMs){
  if($accepted){return "closeConfirmed=true editor=$EditorId elapsedMs=$($timer.ElapsedMilliseconds)"}
  return
 }
 Start-Sleep -Milliseconds 75
}while($true)
