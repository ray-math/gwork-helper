param([Parameter(Mandatory)][string]$Name,[Parameter(Mandatory)][string]$School,[switch]$OpenMenu,[switch]$Selected)
$ErrorActionPreference='Stop'
$eumGate=[Threading.Mutex]::new($false,'Local\GworkPersonal.Eum.UI')
$hasGate=$false
$focus=$null
try {
 try {$hasGate=$eumGate.WaitOne(45000)} catch [Threading.AbandonedMutexException] {$hasGate=$true}
 if(!$hasGate){throw 'EUM_BUSY_NO_ACTION'}
 $focus=& "$PSScriptRoot/eum-ui.ps1" 
if([string]::IsNullOrWhiteSpace($School) -or $Name -notmatch '^[가-힣]{2,8}$'){throw 'SCHOOL_ONLY'}
Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes,Accessibility
Add-Type -IgnoreWarnings -WarningAction SilentlyContinue -ReferencedAssemblies @([Accessibility.IAccessible].Assembly.Location,'System.Text.RegularExpressions') -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Text.RegularExpressions;
using Accessibility;
public class EumRoster {
[StructLayout(LayoutKind.Sequential)]struct Point{public int x,y;}
[DllImport("user32.dll")]static extern bool ScreenToClient(IntPtr h,ref Point p);
[DllImport("oleacc.dll")] static extern int AccessibleObjectFromWindow(IntPtr h,uint id,ref Guid iid,[MarshalAs(UnmanagedType.Interface)]out object obj);
[DllImport("oleacc.dll")] static extern int AccessibleChildren(IAccessible obj,int start,int count,[Out,MarshalAs(UnmanagedType.LPArray,SizeParamIndex=2)]object[] kids,out int got);
[DllImport("user32.dll")] static extern bool PostMessage(IntPtr h,int msg,IntPtr w,IntPtr l);
public static void SchoolTab(IntPtr h){
 var pos=(IntPtr)((126<<16)|100);
 PostMessage(h,512,IntPtr.Zero,pos);PostMessage(h,513,(IntPtr)1,pos);PostMessage(h,514,IntPtr.Zero,pos);
}
public static bool Check(IntPtr h,string school,string name,bool open,bool selected){
 var g=typeof(IAccessible).GUID;object o;
 if(AccessibleObjectFromWindow(h,0xfffffffc,ref g,out o)!=0)return false;
 var a=(IAccessible)o;int n=a.accChildCount,got;
 if(n<2||n>1500)return false;
 var kids=new object[n];AccessibleChildren(a,0,n,kids,out got);
 if(got!=n)return false;
 object target=null;string match="";
 for(int i=0;i<n;i++){
  object id=kids[i];if(!(id is int)||a.get_accRole(id).ToString()!="36")return false;
  var text=(a.get_accName(id)??"").Trim();var depth=a.get_accValue(id);
  if(i==0){if(text!=school||depth!="0")return false;continue;}
  if(depth=="0")break;
  if(depth!="1"||!Regex.IsMatch(text,"^"+Regex.Escape(name)+@"(?:\s|\[|$)"))continue;
  if(target!=null||!Regex.IsMatch(text,@"^\S+\s+(교사|교장|교감|수석교사|기간제교사|[가-힣]+부장)(\s|\(|\[|$)"))return false;
  target=id;match=text;
 }
 if(target==null)return false;
 if(selected&&(Convert.ToInt32(a.get_accState(target))&2)==0)return false;
 if(!open)return true;
 if(!selected)a.accSelect(2,target);
 int x,y,w,height;a.accLocation(out x,out y,out w,out height,target);
 if(w<4||height<4||a.accChildCount!=n||a.get_accName(target).Trim()!=match||(Convert.ToInt32(a.get_accState(target))&2)==0)return false;
 var p=new Point{x=x+Math.Min(24,w/2),y=y+height/2};
 if(!ScreenToClient(h,ref p)||p.x<0||p.y<0)return false;
 IntPtr pos=(IntPtr)((p.y<<16)|p.x);
 return PostMessage(h,0x204,(IntPtr)2,pos)&&PostMessage(h,0x205,IntPtr.Zero,pos);
}
}
'@
$proc=Get-Process ucware_m
$ae=[System.Windows.Automation.AutomationElement]
$ts=[System.Windows.Automation.TreeScope]
$windows=$ae::RootElement.FindAll($ts::Children,[System.Windows.Automation.PropertyCondition]::new($ae::ProcessIdProperty,[int]$proc.Id))
$main=@($windows|Where-Object {$_.Current.ClassName -eq 'TFM_ucware_main.UnicodeClass'})
if($main.Count -ne 1){throw 'EUM_MAIN_REQUIRED'}
function Visible-EumMain {$main[0].FindAll($ts::Descendants,[System.Windows.Automation.Condition]::TrueCondition)|Where-Object {!$_.Current.IsOffscreen}}
function Test-EumSchool {Visible-EumMain|Where-Object {$_.Current.ClassName -like 'TTabSheet*' -and $_.Current.Name -eq '부서'}}
if(!(Test-EumSchool)){
 $panel=@(Visible-EumMain|Where-Object {$_.Current.ClassName -eq 'TPanel' -and $_.Current.BoundingRectangle.Height -eq 140 -and $_.Current.BoundingRectangle.Width -ge 300})
 if($panel.Count -ne 1 -or ($windows|Where-Object {$_.Current.ClassName -match '32768|msgbox'})){throw 'EUM_TAB_UNAVAILABLE'}
 [EumRoster]::SchoolTab($panel[0].Current.NativeWindowHandle)
 for($i=0;$i -lt 24;$i++){Start-Sleep -Milliseconds 85;if(Test-EumSchool){break}}
 if(!(Test-EumSchool)){throw 'SCHOOL_TAB_NOT_CONFIRMED'}
}
$trees=@($main[0].FindAll($ts::Descendants,[System.Windows.Automation.Condition]::TrueCondition)|Where-Object {$_.Current.ClassName -eq 'TOnUniTntTreeview.UnicodeClass' -and !$_.Current.IsOffscreen})
if($trees.Count -ne 1 -or ![EumRoster]::Check($trees[0].Current.NativeWindowHandle,$School,$Name,$OpenMenu.IsPresent,$Selected.IsPresent)){throw 'SCHOOL_TEACHER_NOT_UNIQUE'}
$true
} finally {
 if($focus){$focus.Dispose()}
 if($hasGate){$eumGate.ReleaseMutex()}
 $eumGate.Dispose()
}
