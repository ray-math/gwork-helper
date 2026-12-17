param([string]$Group,[string[]]$Name,[switch]$OpenDraft)
$ErrorActionPreference='Stop'
$eumGate=[Threading.Mutex]::new($false,'Local\GworkPersonal.Eum.UI')
$hasGate=$false
$focus=$null
try {
 try {$hasGate=$eumGate.WaitOne(45000)} catch [Threading.AbandonedMutexException] {$hasGate=$true}
 if(!$hasGate){throw 'EUM_BUSY_NO_ACTION'}
 $focus=& "$PSScriptRoot/eum-ui.ps1" 
Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes,Accessibility
if(!('EumGroupRead' -as [type])){
Add-Type -IgnoreWarnings -WarningAction SilentlyContinue -ReferencedAssemblies ([Accessibility.IAccessible].Assembly.Location) -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public class EumGroupRead {
 [DllImport("oleacc.dll")]static extern int AccessibleObjectFromWindow(IntPtr h,uint kind,ref Guid iid,[MarshalAs(UnmanagedType.Interface)]out object o);
 [DllImport("oleacc.dll")]static extern int AccessibleChildren([MarshalAs(UnmanagedType.Interface)]object o,int start,int count,[Out,MarshalAs(UnmanagedType.LPArray,SizeParamIndex=2)]object[] items,out int got);
 [StructLayout(LayoutKind.Sequential)]struct Pt{public int x,y;}
 [DllImport("user32.dll")]static extern bool ScreenToClient(IntPtr h,ref Pt pt);
 [DllImport("user32.dll")]public static extern bool PostMessage(IntPtr h,int m,IntPtr w,IntPtr l);
 [DllImport("user32.dll")]public static extern IntPtr SendMessage(IntPtr h,int m,IntPtr w,IntPtr l);
 [DllImport("user32.dll")]public static extern int GetMenuItemCount(IntPtr h);
 [DllImport("user32.dll")]public static extern uint GetMenuState(IntPtr h,int i,int mode);
 public static string Value(IntPtr h){
 Guid g=typeof(Accessibility.IAccessible).GUID;object o;
 if(AccessibleObjectFromWindow(h,0xfffffffc,ref g,out o)!=0)throw new Exception("memo unavailable");
 return ((Accessibility.IAccessible)o).get_accValue(0)??"";
 }
 public static string[] Rows(IntPtr h,string open=""){
 Guid g=typeof(Accessibility.IAccessible).GUID;object o;
 if(AccessibleObjectFromWindow(h,0xfffffffc,ref g,out o)!=0)throw new Exception("tree unavailable");
 var a=(Accessibility.IAccessible)o;int n=a.accChildCount,got;
 if(n<1||n>3000)throw new Exception("group tree");
 object[] items=new object[n];AccessibleChildren(a,0,n,items,out got);
 if(n!=got)throw new Exception("incomplete tree");
 string[] rows=new string[n];
 for(int i=0;i<n;i++){var id=items[i];rows[i]=a.get_accValue(id)+"|"+a.get_accName(id);}
 if(open!=""){
 int ix=Array.FindIndex(rows,s=>s.StartsWith("0|"+open+" /add_emoticon",StringComparison.Ordinal));
 if(ix<0)throw new Exception("group missing");
 var id=items[ix];int x,y,w,t;a.accLocation(out x,out y,out w,out t,id);
 var p=new Pt{x=x+Math.Min(75,w/2),y=y+t/2};
 if(w<2||t<2||!ScreenToClient(h,ref p)||p.x<0||p.y<0||"0|"+a.get_accName(id)!=rows[ix])throw new Exception("group changed");
 var pos=(IntPtr)((p.y<<16)|p.x);PostMessage(h,516,(IntPtr)2,pos);PostMessage(h,517,IntPtr.Zero,pos);
 }
 return rows;
 }
}
'@
}
$ae=[Windows.Automation.AutomationElement];$ts=[Windows.Automation.TreeScope]
$wins=$ae::RootElement.FindAll($ts::Children,[Windows.Automation.PropertyCondition]::new($ae::ProcessIdProperty,[int](Get-Process ucware_m).Id))
$main=@($wins|Where-Object {$_.Current.ClassName -like 'TFM_ucware_main.*'})
if($main.Count -ne 1){throw 'EUM_MAIN_REQUIRED'}
$nodes=$main[0].FindAll($ts::Descendants,[Windows.Automation.Condition]::TrueCondition)|Where-Object {!$_.Current.IsOffscreen}
$tree=@($nodes|Where-Object {$_.Current.ClassName -like 'TOnUniTntTreeview.*'})
if($tree.Count -ne 1 -or !($nodes|Where-Object {$_.Current.ClassName -like 'TTabSheet*' -and $_.Current.Name -eq '개인'})){throw 'OPEN_MY_GROUP'}
$groups=@{}
foreach($row in [EumGroupRead]::Rows($tree[0].Current.NativeWindowHandle)){
 $depth,$label=$row -split '\|',2
 if($depth -eq '0'){
  $key=($label -split ' /add_emoticon')[0].Trim()
  if(!$key -or $groups.ContainsKey($key)){throw 'ambiguous group'}
  $groups[$key]=@()
 }elseif($depth -eq '1' -and $key){$groups[$key]+=($label.Trim() -split '[ \[]')[0]}else{throw 'unknown structure'}
}
if($Group -and !$groups.ContainsKey($Group)){throw 'group not found'}
foreach($key in $groups.Keys){
 if($Group -and $Group -ne $key){continue}
 $members=$groups[$key]
 $match=$Name.Count -gt 0 -and $members.Count -eq $Name.Count -and @($members|Sort-Object -Unique).Count -eq $members.Count -and @($Name|Sort-Object -Unique).Count -eq $Name.Count -and !@($members|Where-Object {$_ -notin $Name}).Count
 if($OpenDraft){
  if(!$Group -or !$members.Count -or ($Name.Count -and !$match) -or @($members|Sort-Object -Unique).Count -ne $members.Count){throw 'group mismatch'}
  function Find-EumGroupWindow($cls){$ae::RootElement.FindAll($ts::Children,[Windows.Automation.PropertyCondition]::new($ae::ProcessIdProperty,[int](Get-Process ucware_m).Id))|Where-Object {$_.Current.ClassName -eq $cls}}
  function Wait-EumGroupWindow($cls){
   for($i=0;$i -lt 40;$i++){$found=@(Find-EumGroupWindow $cls);if($found.Count -eq 1){return $found[0]};Start-Sleep -Milliseconds 80}
   throw 'window unavailable'
  }
  $editor='TFM_ucw_send_msg.UnicodeClass'
  if((Find-EumGroupWindow $editor) -or (Find-EumGroupWindow '#32768')){throw 'busy'}
  $null=[EumGroupRead]::Rows($tree[0].Current.NativeWindowHandle,$key)
  $pop=Wait-EumGroupWindow '#32768'
  $h=$pop.Current.NativeWindowHandle
  $m=[EumGroupRead]::SendMessage($h,481,0,0)
  if([EumGroupRead]::GetMenuItemCount($m) -ne 13 -or ((0..12|ForEach-Object {[EumGroupRead]::GetMenuState($m,$_,1024) -band 0xff7f}) -join ',') -ne '256,256,2307,256,256,2307,259,2307,2067,1296,2307,256,256'){throw 'group menu changed'}
  $null=[EumGroupRead]::PostMessage($h,258,109,1)
  $draft=Wait-EumGroupWindow $editor
  $focus.Restore()
  for($j=0;$j -lt 35;$j++){
   Start-Sleep -Milliseconds 100
   $fields=@($draft.FindAll($ts::Descendants,[Windows.Automation.Condition]::TrueCondition)|Where-Object {$_.Current.ClassName -like 'TTntMemo.*'}|ForEach-Object {[EumGroupRead]::Value($_.Current.NativeWindowHandle).Trim()}|Where-Object {$_})
   if($fields.Count -eq 1 -and (($fields[0].TrimEnd(',').Split(',')|Sort-Object) -join ',') -ceq (($members|Sort-Object) -join ',')){
    return [pscustomobject]@{group=$key;count=$members.Count;window=$draft.Current.NativeWindowHandle;verified=$true;sent=$false}
   }
  }
  throw 'recipient mismatch'
 }
 [pscustomobject]@{group=$key;count=$members.Count;nameSetMatches=$match;sent=$false}
}
} finally {
 if($focus){$focus.Dispose()}
 if($hasGate){$eumGate.ReleaseMutex()}
 $eumGate.Dispose()
}
