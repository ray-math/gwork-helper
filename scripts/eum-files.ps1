function Get-EumFiles([string[]]$Attachment){
if($Attachment){
 $items=@(foreach($path in $Attachment){
  if([string]::IsNullOrWhiteSpace($path)){throw 'empty attachment path'}
  $entry=Get-Item -LiteralPath $path -ErrorAction Stop
  if($entry -isnot [IO.FileInfo] -or $entry.FullName -notmatch '^[A-Za-z]:\\' -or $entry.Length -lt 1 -or $entry.Extension -notmatch '^\.(xlsx?|docx?|pptx?|hwpx?|odt|pdf|csv|txt|png|jpe?g)$'){throw 'unsupported attachment'}
  $entry
 })
 if(@($items.Name|Sort-Object -Unique).Count -ne $items.Count){throw 'duplicate attachment name'}
 return $items
}
}
function Get-EumAttachmentStatus($editor,$items,[type]$api,$recipient,$title){
 if(!$items.Count){return 'notRequested'}
 $nodes=Get-Elements $editor
 $current=@($nodes|Where-Object {$_.Current.ClassName -eq 'TTntMemo.UnicodeClass'}|ForEach-Object {$api::Value($_.Current.NativeWindowHandle).Trim()}|Where-Object {$_})
 $subjects=@($nodes|Where-Object {$_.Current.ClassName -eq 'TTntEdit.UnicodeClass'})
 if($current.Count -ne 1 -or $current[0] -cne $recipient -or $subjects.Count -ne 1 -or $api::Value($subjects[0].Current.NativeWindowHandle) -cne $title){throw 'draft changed'}
 foreach($item in $items){
  $now=Get-Item -LiteralPath $item.FullName -ErrorAction Stop
  if($now.Length -ne $item.Length -or $now.LastWriteTimeUtc -ne $item.LastWriteTimeUtc){throw 'ATTACHMENT_SOURCE_CHANGED'}
 }
 $panel=@($nodes|Where-Object {$_.Current.ClassName -eq 'TOnUniChatView' -and !$_.Current.IsOffscreen})
 if($panel.Count -ne 1){return 'unverified'}
 $rows=@(Get-Elements $panel[0]|Where-Object {$_.Current.ControlType -eq [Windows.Automation.ControlType]::ListItem})
 if(!$rows.Count){return 'unverified'}
 if($rows.Count -ne $items.Count){return 'unverified'}
 for($i=0;$i -lt $items.Count;$i++){
  if($rows[$i].Current.Name -cne $items[$i].Name){return 'unverified'}
 }
 return 'verified'
}
function Add-EumFiles($editor,$nodes,$items,[type]$api){
 $file=if($items.Count -eq 1){$items[0].FullName}else{($items|ForEach-Object {'"'+$_.FullName+'"'}) -join ' '}
 if((Get-EumWindow '#32770')){throw 'file dialog busy'}
 $chat=@($nodes|Where-Object {$_.Current.ClassName -eq 'TOnUniChatView' -and !$_.Current.IsOffscreen})
 if($chat.Count -ne 1){throw 'attachment panel unavailable'}
 $r=$chat[0].Current.BoundingRectangle
 if($r.Width -lt 140 -or $r.Height -lt 42){throw 'attachment panel hidden'}
 $pos=([int]($r.Height/2) -shl 16) -bor [int]($r.Width/2)
 foreach($msg in 512,513,514){$null=$api::PostMessage($chat[0].Current.NativeWindowHandle,$msg,[int]($msg -eq 513),$pos)}
 for($tick=0;$tick -lt 35;$tick++){
  $dialogs=@(Get-EumWindow '#32770')
  if($dialogs.Count){break}
  Start-Sleep -Milliseconds 70
 }
 if($dialogs.Count -ne 1){throw 'file dialog unavailable'}
 $dialog=$dialogs[0]
 Start-Sleep -Milliseconds 240
 if($dialog.Current.Name -ne '열기' -or $editor.Current.IsEnabled){throw 'file dialog not modal'}
 $dn=Get-Elements $dialog
$f=@($dn|Where-Object {$_.Current.AutomationId -eq '1148' -and $_.Current.ClassName -eq 'Edit'})
$btn=@($dn|Where-Object {$_.Current.AutomationId -eq '1' -and $_.Current.Name -eq '열기(O)'})
if($f.Count -ne 1 -or $btn.Count -ne 1){throw 'file controls'}
$fh=$f[0].Current.NativeWindowHandle
if($api::Value($fh) -or $api::SendMessage($fh,12,0,$file) -ne 1 -or $api::Value($fh) -cne $file){throw 'file changed'}
$null=$api::PostMessage($btn[0].Current.NativeWindowHandle,245,0,0)
$focus.Restore()
 Start-Sleep -Milliseconds 150

 for($tick=0;$tick -lt 25 -and !$editor.Current.IsEnabled;$tick++){Start-Sleep -Milliseconds 100}
 if(!$editor.Current.IsEnabled -or (Get-EumWindow '#32770') -or (Get-EumWindow 'TFM_ucw_msgbox.UnicodeClass')){throw 'file selection unresolved'}
}
