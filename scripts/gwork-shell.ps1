param([switch]$Shortcut,[int]$OwnerId,[switch]$Check,[switch]$MigrateOnly)
$ErrorActionPreference='Stop'
$iconName='gwork.ico'
$icon=(Join-Path $PSScriptRoot $iconName)+',0'
$suffix=' -Portal'
$oldExe=Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
$oldArgs='-NoLogo -NoProfile -STA -WindowStyle Hidden -ExecutionPolicy Bypass -File "'+(Join-Path $PSScriptRoot 'open-main.ps1')+'"'+$suffix
$exe=Join-Path $env:SystemRoot 'System32\wscript.exe'
$launcher=Join-Path $PSScriptRoot 'open-quiet.vbs'
$argsText='//nologo "'+$launcher+'"'+$suffix
if(!(Test-Path -LiteralPath $launcher -PathType Leaf) -or !(Test-Path -LiteralPath (Join-Path $env:SystemRoot 'System32\vbscript.dll')) -or $PSScriptRoot.Contains('%')){
 $exe=$oldExe
 $argsText=$oldArgs
}
if($Shortcut){
 $name='Gwork.lnk'
 $file=Join-Path ([Environment]::GetFolderPath('DesktopDirectory')) $name
 $legacyNames=@('Gwork 바로열기.lnk',('나이스'+' 바로 열기.lnk'))
 $shell=New-Object -ComObject WScript.Shell
 $owned=@(foreach($legacy in $legacyNames){
   $path=Join-Path (Split-Path $file -Parent) $legacy
   if(!(Test-Path -LiteralPath $path -PathType Leaf) -or
      ((Get-Item -LiteralPath $path).Attributes -band [IO.FileAttributes]::ReparsePoint)){continue}
   $prior=$shell.CreateShortcut($path)
   $portal=$legacy.StartsWith('Gwork')
   $expected=if($portal){$oldArgs}else{$oldArgs.Substring(0,$oldArgs.Length-$suffix.Length)}
   $quiet='//nologo "'+$launcher+'"'
   if($portal){$quiet+=$suffix}
   if(($prior.TargetPath -eq $oldExe -and $prior.Arguments -eq $expected) -or
      ($prior.TargetPath -eq (Join-Path $env:SystemRoot 'System32\wscript.exe') -and $prior.Arguments -eq $quiet)){
     $path
   }
 })
 if($MigrateOnly -and !$owned.Count){return}
 $link=$shell.CreateShortcut($file)
 if(!$Check){
  $exists=Test-Path -LiteralPath $file
  $known=($link.TargetPath -eq $oldExe -and $link.Arguments -eq $oldArgs) -or ($link.TargetPath -eq $exe -and $link.Arguments -eq $argsText)
  if($exists -and (!$known -or ((Get-Item -LiteralPath $file).Attributes -band [IO.FileAttributes]::ReparsePoint))){throw 'GWORK_LINK_EXISTS'}
  $link.TargetPath=$exe
  $link.Arguments=$argsText
  $link.IconLocation=$icon
  if(!$exists){
   $link.WorkingDirectory=Split-Path $PSScriptRoot -Parent
   $link.Description='Gwork'
  }
  $link.Save()
  $link=$shell.CreateShortcut($file)
 }
 if($link.TargetPath -ne $exe -or $link.Arguments -ne $argsText -or $link.IconLocation.Replace(', ',',') -ne $icon){throw 'GWORK_LINK_UNVERIFIED'}
 # Migrate only shortcuts belonging to this installation, after verifying the new link.
 if(!$Check){
  foreach($path in $owned){Remove-Item -LiteralPath $path}
 }
 Write-Output $file
 return
}
if($OwnerId -le 0){throw 'GWORK_OWNER_REQUIRED'}
$owner=Get-CimInstance Win32_Process -Filter "ProcessId=$OwnerId AND Name='node.exe'"
if(!$owner -or !$owner.CommandLine.Contains((Join-Path $PSScriptRoot 'launch-host.cjs'))){throw 'GWORK_OWNER_UNKNOWN'}
$edge=@(Get-CimInstance Win32_Process -Filter "ParentProcessId=$OwnerId AND Name='msedge.exe'" | Where-Object {$_.CommandLine -match 'remote-debugging-pipe' -and $_.CommandLine -match 'edge-[0-9a-f]{24}|playwright.*profile'})
if($edge.Count -ne 1){throw 'GWORK_EDGE_UNKNOWN'}
Add-Type -TypeDefinition @'
using System;
using System.Text;
using System.Runtime.InteropServices;
public static class GworkShell {
 [StructLayout(LayoutKind.Sequential)] struct Key {public Guid fmt;public uint id;}
 [StructLayout(LayoutKind.Explicit,Size=24)] struct Value {
  [FieldOffset(0)] public ushort type;
  [FieldOffset(8)] public IntPtr ptr;
 }
 [ComImport,Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99"),InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
 interface Store {
  void GetCount(out uint n);
  void GetAt(uint i,out Key key);
  void GetValue(ref Key key,out Value value);
  void SetValue(ref Key key,ref Value value);
  void Commit();
 }
 delegate bool Callback(IntPtr h,IntPtr data);
 [DllImport("user32.dll")] static extern bool EnumWindows(Callback cb,IntPtr data);
 [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
 [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h,out uint pid);
 [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr h,StringBuilder text,int size);
 [DllImport("shell32.dll",PreserveSig=false)] static extern void SHGetPropertyStoreForWindow(IntPtr h,ref Guid id,out Store store);
 [DllImport("ole32.dll")] static extern int PropVariantClear(ref Value v);
 public static int Apply(uint pid,string command,string icon,bool check){
  int count=0;
  EnumWindows(delegate(IntPtr h,IntPtr unused){
   uint id; GetWindowThreadProcessId(h,out id);
   if(id!=pid||!IsWindowVisible(h))return true;
   var name=new StringBuilder(128); GetClassName(h,name,128);
   if(name.ToString()!="Chrome_WidgetWin_1")return true;
   Store store; Guid iid=typeof(Store).GUID;
   try{SHGetPropertyStoreForWindow(h,ref iid,out store);}catch(COMException){return true;}
   try{
    var values=new string[]{command,icon,"Gwork","Gwork.Helper.Portal"};
    for(int i=0;i<values.Length;i++){
     Key k=new Key{fmt=new Guid("9F4C2855-9F79-4B39-A8D0-E1D42DE1D5F3"),id=(uint)(i+2)};
     if(!check){
      Value v=new Value{type=31,ptr=Marshal.StringToCoTaskMemUni(values[i])};
      try{store.SetValue(ref k,ref v);}finally{PropVariantClear(ref v);}
     }
     Value actual;store.GetValue(ref k,out actual);
     try{if(actual.type!=31||Marshal.PtrToStringUni(actual.ptr)!=values[i])return true;}
     finally{PropVariantClear(ref actual);}
    }
    count++;
   }catch(COMException){return true;}finally{Marshal.ReleaseComObject(store);}
   return true;
  },IntPtr.Zero);
  return count;
 }
}
'@
$count=[GworkShell]::Apply($edge[0].ProcessId,('"'+$exe+'" '+$argsText),$icon,$Check.IsPresent)
if(!$count){throw 'GWORK_ICON_UNVERIFIED'}
@{verifiedWindows=$count}|ConvertTo-Json -Compress
