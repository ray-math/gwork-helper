using namespace System.Windows.Automation
param([ValidateSet('Inspect','Close')][string]$Mode)
$ErrorActionPreference='Stop'
$exe=Join-Path ([Environment]::GetFolderPath('ProgramFilesX86')) 'kedu\WXSClient.exe'
$app=Get-Process -Id $env:WXS_ID
function Test-Identity {
 $app.Refresh()
 return (!$app.HasExited -and $app.Path -eq $exe -and "$($app.StartTime.Ticks)" -ceq $env:WXS_TICKS -and "$($app.MainWindowHandle)" -ceq $env:WXS_HWND -and $app.MainWindowTitle -ceq $env:NEIS_DOC_TITLE)
}
if(!(Test-Identity)){return}
$parent=(Get-CimInstance Win32_Process -Filter "ProcessId=$($app.Id)").ParentProcessId
$edge=Get-CimInstance Win32_Process -Filter "ProcessId=$parent AND Name='msedge.exe'"
if($edge.ParentProcessId -ne [int]$env:WXS_HOST -or $edge.CommandLine -notmatch 'remote-debugging-pipe'){return}
Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes
$roots=[AutomationElement]::RootElement.FindAll([TreeScope]::Children,[PropertyCondition]::new([AutomationElement]::ProcessIdProperty,$app.Id))
$root=$roots|Where-Object {$_.Current.NativeWindowHandle -eq $app.MainWindowHandle.ToInt64()}
if($root.Current.ProcessId -ne $app.Id){return}
Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class WebDocument {
 [DllImport("user32.dll")] public static extern IntPtr GetWindow(IntPtr window,uint cmd);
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
function Test-Revision([string]$message,[string[]]$buttons){
 if($buttons.Count -ne 1 -or $buttons[0] -cne '확인'){return $false}
 $text=$message -replace '\s+',''
 return $text -cmatch '^(?:(?:본|해당|이)?(?:문서가|문서는|문서의|문서내용이|본문이|내용이))?(?:최종)?결재자(?:(?:에의해|에의하여)(?:문서(?:의)?|본문|내용)?(?:내용)?[이가]?(?:수정|변경)되었습니다|가(?:문서|본문|내용)?[을를]?(?:수정|변경)하였습니다|가(?:수정|변경)한(?:내역|내용|사항)이있습니다)\.?$'
}
$timer=[Diagnostics.Stopwatch]::StartNew()
$notice=$null
do{
 if(!(Test-Identity)){return}
 $pane=$root.FindFirst([TreeScope]::Descendants,[PropertyCondition]::new([AutomationElement]::ClassNameProperty,'Internet Explorer_Server'))
 if(!$pane){Start-Sleep -Milliseconds 200;continue}
 try{$doc=[WebDocument]::Read([IntPtr]$pane.Current.NativeWindowHandle)}catch{Start-Sleep -Milliseconds 200;continue}
 if($doc.location.protocol -cne 'https:' -or $doc.location.host -cne 'klef.gwe.go.kr' -or $doc.location.pathname -cne '/bms/cz/cb/viw/retrieveDoccrdInqire.do'){return}
 $txt=[string]$doc.body.innerText
 $card=$txt.Contains('문서관리카드조회') -and $txt.Contains('본문복사') -and $txt -notmatch '(?m)^\s*(임시저장|결재올림|상신|승인요청)\s*$'
 if(!$root.Current.IsEnabled){
   if($Mode -ne 'Inspect'){return}
   if($notice){'{"code":"WXS_NOTICE_REVIEW"}';return}
   $wins=[AutomationElement]::RootElement.FindAll([TreeScope]::Children,[PropertyCondition]::new([AutomationElement]::ProcessIdProperty,$app.Id))
   $dialogs=@($wins|Where-Object {$_.Current.NativeWindowHandle -ne $root.Current.NativeWindowHandle -and $_.Current.IsEnabled -and $_.Current.ClassName -eq '#32770'})
   if($dialogs.Count -eq 1 -and $card -and [WebDocument]::GetWindow([IntPtr]$dialogs[0].Current.NativeWindowHandle,4) -eq $app.MainWindowHandle){
     $items=$dialogs[0].FindAll([TreeScope]::Descendants,[Condition]::TrueCondition)
     $buttons=@($items|Where-Object {$_.Current.ControlType -eq [ControlType]::Button})
     $texts=@($items|Where-Object {$_.Current.ClassName -eq 'Static' -and $_.Current.Name.Trim()}|ForEach-Object {$_.Current.Name.Trim()})
     if($texts.Count -eq 1 -and (Test-Revision $texts[0] @($buttons|ForEach-Object {$_.Current.Name})) -and (Test-Identity)){
       $buttons[0].GetCurrentPattern([InvokePattern]::Pattern).Invoke()
       $notice='approverRevision'
       Start-Sleep -Milliseconds 300
       continue
     }
     '{"code":"WXS_NOTICE_REVIEW"}'
     return
   }
 }elseif($card){
   if($Mode -eq 'Inspect'){@{ready=$true;notice=$notice}|ConvertTo-Json -Compress;return}
   if((Test-Identity) -and $root.Current.IsEnabled -and $app.CloseMainWindow() -and $app.WaitForExit(2500)){'{"closed":true}'}
   return
 }
 Start-Sleep -Milliseconds 240
}while($timer.ElapsedMilliseconds -lt 5500)
