# Guard shared Eum calls. Restore only if Eum replaced the user's foreground window.
if(!('EumFocus' -as [type])){
 Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public sealed class EumFocus : IDisposable {
 [StructLayout(LayoutKind.Sequential)] struct Input {public uint size,tick;}
 [DllImport("user32.dll")] static extern bool GetLastInputInfo(ref Input input);
 [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
 [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h,out uint pid);
 [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
 [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
 [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
 static uint Owner(IntPtr h){uint p;GetWindowThreadProcessId(h,out p);return p;}
 static uint Last(){var s=new Input{size=8};return GetLastInputInfo(ref s)?s.tick:0;}
 readonly object sync=new object();
 System.Threading.Timer timer;
 bool stopped,wasEum;
 IntPtr previous;
 readonly uint eum;
 uint owner,input;
 public int Attempts,Restored;
 public bool InFront { get {return Owner(GetForegroundWindow())==eum;} }
 public EumFocus(uint process){
  eum=process;previous=GetForegroundWindow();owner=Owner(previous);input=Last();
  if(owner!=0 && owner!=eum)timer=new System.Threading.Timer(_=>Restore(),null,20,20);
 }
 public void Restore(){
  lock(sync){
   if(stopped || timer==null)return;
   var fg=GetForegroundWindow();var pid=Owner(fg);uint now=Last();
   if(pid==0)return;
   if(pid!=eum){
    if(wasEum)Restored++;
    wasEum=false;previous=fg;owner=pid;input=now;return;
   }
   if(input==0 || now!=input || Owner(previous)!=owner || !IsWindowVisible(previous)||IsIconic(previous)){
    stopped=true;return;
   }
   wasEum=true;
   if(Attempts<8 && fg==GetForegroundWindow() && Last()==input){Attempts++;SetForegroundWindow(previous);}
  }
 }
 public void Dispose(){lock(sync){Restore();stopped=true;if(timer!=null)timer.Dispose();}}

}
'@
}
[EumFocus]::new([uint32](Get-Process ucware_m -ErrorAction Stop).Id)
