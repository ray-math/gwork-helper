param([switch]$LayoutOnly)
# Guard shared Eum calls. Restore only if Eum replaced the user's foreground window.
if(!('EumFocus' -as [type])){
 Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class EumLayout {
 [StructLayout(LayoutKind.Sequential)] struct Rect { public int left,top,right,bottom; }
 [DllImport("user32.dll")] static extern bool GetClientRect(IntPtr h,out Rect rect);
 [DllImport("user32.dll")] static extern uint GetDpiForWindow(IntPtr h);
 [DllImport("user32.dll")] static extern IntPtr GetWindowDpiAwarenessContext(IntPtr h);
 [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
 public static double[] Metrics(IntPtr h){
  // Measure in the receiver's coordinate system, even on mixed-DPI desktops.
  IntPtr context=GetWindowDpiAwarenessContext(h);
  IntPtr old=context==IntPtr.Zero?IntPtr.Zero:SetThreadDpiAwarenessContext(context);
  if(old==IntPtr.Zero)throw new Exception("EUM_VIEW_CHANGED");
  try{
   Rect r; if(!GetClientRect(h,out r))throw new Exception("EUM_VIEW_CHANGED");
   return new double[]{r.right,r.bottom,GetDpiForWindow(h)/96.0};
  }finally{SetThreadDpiAwarenessContext(old);}
 }
 // Window messages take client units. Legacy DPI virtualization may leave the form at 1x.
 public static double Scale(double w,double h,double dpi,int baseW,int baseH){
  foreach(double s in new double[]{dpi,1.0})
   if(s>=1 && s<=3 && Math.Abs(w-baseW*s)<=2 && Math.Abs(h-baseH*s)<=2)return s;
  return 0;
 }
 public static int Position(double width,double height,double scale,int row,bool saveAs){
  int x=(int)Math.Round(width-(saveAs?52:117)*scale), y=(int)Math.Round((18+39*(row-1))*scale);
  if(scale<1||scale>3||row<1||row>20||width<420*scale||y+12*scale>height||x>32767||y>32767)throw new Exception("UNSUPPORTED_FILE_LAYOUT");
  return (y<<16)|x;
 }
 public static int Toolbar(IntPtr h){
  var m=Metrics(h);double s=Scale(m[0],m[1],m[2],396,140);
  return s==0?0:((int)Math.Round(86*s)<<16)|(int)Math.Round(258*s);
 }
}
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
if($LayoutOnly){return}
[EumFocus]::new([uint32](Get-Process ucware_m -ErrorAction Stop).Id)
