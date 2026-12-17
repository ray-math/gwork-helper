# Recall is opt-in. SentAt is local Korean wall time, including seconds.
param([Parameter(Mandatory)][string]$Subject,[Parameter(Mandatory)][string[]]$Name,
      [Parameter(Mandatory)][string]$SentAt,[switch]$Recall)
$ErrorActionPreference='Stop'
$ko=[cultureinfo]'ko-KR'
$at=[datetime]::ParseExact($SentAt,'yyyy-MM-dd HH:mm:ss',[cultureinfo]::InvariantCulture)
if(!$Subject.Trim() -or $Subject -match '[\r\n]|,\s*발신일시:' -or !$Name.Count -or ($Name -notmatch '^[가-힣]{2,8}$') -or @($Name|Sort-Object -Unique).Count -ne $Name.Count){throw 'INVALID_RECALL_TARGET'}
$gate=[Threading.Mutex]::new($false,'Local\GworkPersonal.Eum.UI')
$locked=$false
try {
 try {$locked=$gate.WaitOne(45000)} catch [Threading.AbandonedMutexException] {$locked=$true}
 if(!$locked){throw 'EUM_BUSY_NO_ACTION'}
 $focus=& "$PSScriptRoot/eum-ui.ps1"
 $proof=@'
const path=require('node:path'),{DatabaseSync}=require('node:sqlite');
const [subject,people,when]=process.argv.slice(2);
const home=process.env.GWE_TALK_HOME||path.join(process.env.SystemDrive||'C:','/UCWARE/GWE Talk');
if(!/^[A-Za-z]:[\\/]/.test(home))process.exit(2);
const db=new DatabaseSync(path.join(home,'Data/message/msg_data.db'),{readOnly:true});
const rows=db.prepare("SELECT msg_recv_name names,msg_refer_recv_ids cc,msg_hidden_recv_ids hidden,msg_file_list files FROM tbl_message WHERE msg_owner_id=msg_send_id AND msg_kind='send' AND msg_subject=? AND substr(msg_send_date,1,14)=?").all(subject,when);
db.close();
if(rows.length!==1||rows[0].cc||rows[0].hidden)process.exit(3);
const names=rows[0].names.split(',').map(n=>n.trim());
if(names.slice().sort().join(',')!==people.split(',').sort().join(','))process.exit(4);
console.log(JSON.stringify({first:names[0],attached:!!rows[0].files}));
'@ | node --no-warnings - $Subject ($Name -join ',') ($at.AddHours(-9).ToString('yyyyMMddHHmmss'))
 if($LASTEXITCODE -ne 0 -or !$proof){throw 'RECALL_TARGET_NOT_UNIQUE_OR_MISMATCH'}
 $meta=$proof|ConvertFrom-Json
 $who=$meta.first
 if($Name.Count -gt 1){$who+=" 등 $($Name.Count) 명"}
 $prefix=if($meta.attached){'<file>,  '}else{''}
 $target=$prefix+"수신인: $who,  제목: $Subject,  발신일시: "+$at.ToString('yyyy-MM-dd tt h:mm:ss',$ko)
 Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes,Accessibility
 if(!('EumRecall' -as [type])){
 Add-Type -IgnoreWarnings -WarningAction SilentlyContinue -ReferencedAssemblies ([Accessibility.IAccessible].Assembly.Location) -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using Accessibility;
public static class EumRecall {
 [DllImport("oleacc.dll")]static extern int AccessibleObjectFromWindow(IntPtr h,uint kind,ref Guid iid,[MarshalAs(UnmanagedType.Interface)]out object o);
 [DllImport("oleacc.dll")]static extern int AccessibleChildren([MarshalAs(UnmanagedType.Interface)]object o,int start,int count,[Out,MarshalAs(UnmanagedType.LPArray,SizeParamIndex=2)]object[] items,out int got);
 [DllImport("user32.dll")]static extern IntPtr SendMessageTimeout(IntPtr h,int msg,IntPtr w,IntPtr l,uint flags,uint ms,out IntPtr result);
 [DllImport("user32.dll")]static extern bool PostMessage(IntPtr h,int m,IntPtr w,IntPtr l);
 [StructLayout(LayoutKind.Sequential)]struct Pt{public int x,y;}
 [DllImport("user32.dll")]static extern bool ScreenToClient(IntPtr h,ref Pt p);
 static void Click(IntPtr h,int x,int y){
  var pos=(IntPtr)((y<<16)|x);
  if(x<0||y<0||!PostMessage(h,512,IntPtr.Zero,pos)||!PostMessage(h,513,(IntPtr)1,pos)||!PostMessage(h,514,IntPtr.Zero,pos))throw new Exception("control unavailable");
 }
 public static string[] Read(IntPtr h,string target,int action,IntPtr toolbar){
  Guid g=typeof(IAccessible).GUID;object o;
  if(AccessibleObjectFromWindow(h,0xfffffffc,ref g,out o)!=0)throw new Exception("list unavailable");
  var a=(IAccessible)o;int n=a.accChildCount,got;
  if(n<1||n>2000)throw new Exception("empty or oversized list");
  object[] items=new object[n];AccessibleChildren(a,0,n,items,out got);
  if(n!=got)throw new Exception("incomplete list");
  string[] rows=new string[n];IAccessible hit=null;object item=null;
  for(int i=0;i<n;i++){
   var b=items[i] as IAccessible??a;object id=items[i] is int?items[i]:0;
   if(Convert.ToInt32(b.get_accRole(id))!=34)continue;
   rows[i]=(b.get_accDescription(id)??"").Trim();
   if(rows[i]!=target)continue;
   if(hit!=null)throw new Exception("ambiguous");
   hit=b;item=id;
  }
  if(action==0)return rows;
  if(hit==null||(Convert.ToInt32(hit.get_accState(item))&0x18001)!=0)throw new Exception("row unavailable");
  if(action==1){
   int x,y,w,t;hit.accLocation(out x,out y,out w,out t,item);
   Pt p=new Pt{x=x+Math.Min(75,w/2),y=y+t/2};
   if(w<2||t<2||!ScreenToClient(h,ref p))throw new Exception("bounds");
   Click(h,p.x,p.y);
  }else if(action==2){
   IntPtr r;
   if(SendMessageTimeout(h,4146,IntPtr.Zero,IntPtr.Zero,2,1000,out r)==IntPtr.Zero||r.ToInt32()!=1||(Convert.ToInt32(hit.get_accState(item))&2)==0||hit.get_accDescription(item).Trim()!=target)throw new Exception("selection changed");
   Click(toolbar,501,24);
  }
  return rows;
 }
}
'@
 }
 $ae=[Windows.Automation.AutomationElement];$ts=[Windows.Automation.TreeScope]
 function EumWindows {$ae::RootElement.FindAll($ts::Children,[Windows.Automation.PropertyCondition]::new($ae::ProcessIdProperty,[int](Get-Process ucware_m).Id))}
 function SentPage {
  $windows=EumWindows
  $box=@($windows|Where-Object {$_.Current.ClassName -eq 'TFM_ucw_in_out_box.UnicodeClass'})
  if($box.Count -ne 1 -or !$box[0].Current.IsEnabled -or ($windows|Where-Object {$_.Current.ClassName -match 'msgbox|32768|32770'})){throw 'EUM_DIALOG_ACTIVE'}
  $nodes=$box[0].FindAll($ts::Descendants,[Windows.Automation.Condition]::TrueCondition)|Where-Object {!$_.Current.IsOffscreen}
  if(!($nodes|Where-Object {$_.Current.Name -eq '전송쪽지' -and $_.Current.ClassName -eq 'TcxTabSheet'})){throw 'SENT_TAB_CHANGED'}
  $lists=@(foreach($l in $nodes|Where-Object {$_.Current.ClassName -like '*Listview*'}){
   $h=$l.Current.NativeWindowHandle
   $rows=@([EumRecall]::Read($h,$target,0,0)|Where-Object {$_ -match '수신인: .+,  제목: .+,  발신일시: '})
   if($rows.Count){[pscustomobject]@{handle=$h;rows=$rows;nodes=$nodes;top=$box[0].Current.BoundingRectangle.Top}}
  })
  if($lists.Count -ne 1){throw 'SENT_PAGE_UNVERIFIED'}
  $lists[0]
 }
 function RefreshSent {
  $null=& "$PSScriptRoot/eum-pc.ps1" send
  $null=& "$PSScriptRoot/eum-pc.ps1" send -General
  Start-Sleep -Milliseconds 1200
  SentPage
 }
 try {
  $initial=RefreshSent
  $present=$initial.rows -ccontains $target
  if(!$Recall){return [pscustomobject]@{onGeneralSentPage=$present;requested=$false}}
  if(!$present){throw 'NOT_ON_GENERAL_SENT_PAGE'}
  $null=& "$PSScriptRoot/eum-pc.ps1" send
  Start-Sleep -Milliseconds 550
  $localPage=SentPage
  $null=[EumRecall]::Read($localPage.handle,$target,1,0)
  Start-Sleep -Milliseconds 400
  $selected=SentPage
  $toolbar=@($selected.nodes|Where-Object {$_.Current.ClassName -like 'TOnGradientPanel*' -and $_.Current.BoundingRectangle.Height -eq 60 -and $_.Current.BoundingRectangle.Top -eq $selected.top+58 -and $_.Current.BoundingRectangle.Width -gt 700})
  if($toolbar.Count -ne 1 -or $selected.handle -ne $localPage.handle){throw 'LAYOUT_CHANGED'}
  $null=[EumRecall]::Read($selected.handle,$target,2,$toolbar[0].Current.NativeWindowHandle)
  Start-Sleep -Milliseconds 950
  $after=RefreshSent
  $anchor=@($initial.rows|Where-Object {$_ -cne $target -and $after.rows -ccontains $_})
  if(!$anchor.Count -or $after.rows -ccontains $target){throw 'RECALL_UNVERIFIED_DO_NOT_RETRY'}
  [pscustomobject]@{requested=$true;absentFromGeneralSentPage=$true}
 }finally{
  if(!((EumWindows)|Where-Object {$_.Current.ClassName -match 'msgbox|32768|32770'})){$null=& "$PSScriptRoot/eum-pc.ps1" send}
 }
}finally{
 if($focus){$focus.Dispose()}
 if($locked){$gate.ReleaseMutex()}
 $gate.Dispose()
}
