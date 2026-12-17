param([ValidateSet('recv','send')]$Folder='recv',[switch]$General,[switch]$PassList)
$ErrorActionPreference='Stop'
$eumGate=[Threading.Mutex]::new($false,'Local\GworkPersonal.Eum.UI')
$hasGate=$false
$focus=$null
try {
 try {$hasGate=$eumGate.WaitOne(45000)} catch [Threading.AbandonedMutexException] {$hasGate=$true}
 if(!$hasGate){throw 'EUM_BUSY_NO_ACTION'}
 $focus=& "$PSScriptRoot/eum-ui.ps1" 
Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes,Accessibility
if(!('EumPcBox' -as [type])){
Add-Type -IgnoreWarnings -WarningAction SilentlyContinue -ReferencedAssemblies ([Accessibility.IAccessible].Assembly.Location) -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public class EumPcBox {
 [DllImport("oleacc.dll")] static extern int AccessibleObjectFromWindow(IntPtr h,uint kind,ref Guid iid,[MarshalAs(UnmanagedType.Interface)]out object o);
 [DllImport("oleacc.dll")] static extern int AccessibleChildren([MarshalAs(UnmanagedType.Interface)]object o,int start,int count,[Out,MarshalAs(UnmanagedType.LPArray,SizeParamIndex=2)]object[] items,out int got);
 [DllImport("user32.dll")]static extern bool PostMessage(IntPtr h,int m,IntPtr w,IntPtr l);
 [StructLayout(LayoutKind.Sequential)]struct Pt{public int x,y;}
 [DllImport("user32.dll")]static extern bool ScreenToClient(IntPtr h,ref Pt p);
 public static void OpenBox(IntPtr h,int point){
 var pos=(IntPtr)point;
 PostMessage(h,512,IntPtr.Zero,pos);PostMessage(h,513,(IntPtr)1,pos);PostMessage(h,514,IntPtr.Zero,pos);
 }
 public static bool Choose(IntPtr h,string name,bool click,bool general){
 Guid g=typeof(Accessibility.IAccessible).GUID;object o;
 if(AccessibleObjectFromWindow(h,0xfffffffc,ref g,out o)!=0)throw new Exception("tree unavailable");
 var a=(Accessibility.IAccessible)o;int n=a.accChildCount,got;
 if(n<1||n>1000)throw new Exception("folder tree");
 object[] items=new object[n];AccessibleChildren(a,0,n,items,out got);
 if(n!=got)throw new Exception("incomplete tree");
 object hit=null;bool pc=false;
 foreach(var id in items){
 string depth=a.get_accValue(id),label=(a.get_accName(id)??"").Trim();
 if(depth=="0")pc=label.Replace(" ","")==(general?"쪽지함":"내PC쪽지함");
 if(pc&&depth=="1"&&label==name){
 if(hit!=null)throw new Exception("ambiguous folder");
 hit=id;}
 }
 if(hit==null)throw new Exception("expand 내PC 쪽지함");
 int state=Convert.ToInt32(a.get_accState(hit));
 if((state&2)!=0)return true;
 if(!click)return false;
 int x,y,w,t;a.accLocation(out x,out y,out w,out t,hit);
 var p=new Pt{x=x+w/2,y=y+t/2};
 if((state&0x18001)!=0||w<2||t<2||!ScreenToClient(h,ref p)||p.x<0||p.y<0||a.get_accName(hit)!=name)throw new Exception("folder hidden");
 var pos=(IntPtr)((p.y<<16)|p.x);
 PostMessage(h,513,(IntPtr)1,pos);PostMessage(h,514,IntPtr.Zero,pos);return false;
 }
}
'@
}
$ae=[Windows.Automation.AutomationElement];$ts=[Windows.Automation.TreeScope]
$wins=$ae::RootElement.FindAll($ts::Children,[Windows.Automation.PropertyCondition]::new($ae::ProcessIdProperty,[int](Get-Process ucware_m).Id))
$box=@($wins|Where-Object {$_.Current.ClassName -eq 'TFM_ucw_in_out_box.UnicodeClass'})
if(!$box.Count -and !($wins|Where-Object {$_.Current.ClassName -match '32768|msgbox'})){
 $main=@($wins|Where-Object {$_.Current.ClassName -like 'TFM_ucware_main.*'})
 if($main.Count -ne 1){throw 'EUM_MAIN_REQUIRED'}
 # Verify toolbar geometry in native client units.
 $panels=@($main[0].FindAll($ts::Descendants,[Windows.Automation.Condition]::TrueCondition)|Where-Object {$_.Current.ClassName -eq 'TPanel' -and [EumLayout]::Toolbar($_.Current.NativeWindowHandle) -ne 0 -and !$_.Current.IsOffscreen})
 if($panels.Count -ne 1){throw 'EUM_TOOLBAR_CHANGED'}
 $handle=$panels[0].Current.NativeWindowHandle
 $point=[EumLayout]::Toolbar($handle)
 if(!$point){throw 'EUM_TOOLBAR_CHANGED'}
 [EumPcBox]::OpenBox($handle,$point)
 for($j=0;$j -lt 45;$j++){
  Start-Sleep -Milliseconds 100
  $wins=$ae::RootElement.FindAll($ts::Children,[Windows.Automation.PropertyCondition]::new($ae::ProcessIdProperty,[int](Get-Process ucware_m).Id))
  $box=@($wins|Where-Object {$_.Current.ClassName -eq 'TFM_ucw_in_out_box.UnicodeClass'})
  if($box.Count -and ($box[0].FindAll($ts::Descendants,[Windows.Automation.Condition]::TrueCondition)|Where-Object {$_.Current.ClassName -like '*Treeview*'})){break}
 }
}
if($box.Count -ne 1){throw 'OPEN_EUM_BOX'}
if($wins|Where-Object {$_.Current.ClassName -in '#32768','TFM_ucw_msgbox.UnicodeClass'}){throw 'EUM_DIALOG_ACTIVE'}
function Visible-EumNodes($class){
 $filter=[Windows.Automation.PropertyCondition]::new($ae::ClassNameProperty,$class)
 $box[0].FindAll($ts::Descendants,$filter)|Where-Object {!$_.Current.IsOffscreen}
}
$tree=@(Visible-EumNodes 'TOnUniTntTreeview.UnicodeClass')
if($tree.Count -ne 1){throw 'EUM_FOLDER_TREE'}
$folderName,$tab=if($Folder -eq 'recv'){'받은 쪽지함','받은쪽지'}else{'보낸 쪽지함','전송쪽지'}
$h=$tree[0].Current.NativeWindowHandle
$mayClick=$true
for($i=0;$i -lt 40;$i++){
 try {
  $selected=[EumPcBox]::Choose($h,$folderName,$mayClick,$General.IsPresent)
  $mayClick=$false
 }catch{
  if($_.Exception.GetBaseException().Message -notin 'folder tree','incomplete tree','expand 내PC 쪽지함' -or $i -eq 39){throw}
  Start-Sleep -Milliseconds 100
  continue
 }
 if($selected -and @(Visible-EumNodes 'TcxTabSheet'|Where-Object {$_.Current.Name -eq $tab}).Count -eq 1){
  if($PassList){
   $list=@(Visible-EumNodes 'TOnUniTntListview.UnicodeClass')
   if($list.Count -eq 1){return $list[0].Current.NativeWindowHandle}
   if($list.Count -gt 1){throw 'list ambiguous'}
  }else{return $(if($General){"쪽지함 / $folderName"}else{"내PC 쪽지함 / $folderName"})}
 }
 Start-Sleep -Milliseconds 120
}
throw 'EUM_FOLDER_UNVERIFIED'
} finally {
 if($focus){$focus.Dispose()}
 if($hasGate){$eumGate.ReleaseMutex()}
 $eumGate.Dispose()
}
