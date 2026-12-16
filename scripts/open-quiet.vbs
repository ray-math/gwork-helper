Option Explicit
Dim shell, fs, folder, command
Set shell = CreateObject("WScript.Shell")
Set fs = CreateObject("Scripting.FileSystemObject")
folder = fs.GetParentFolderName(WScript.ScriptFullName)
command = """%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe"" -NoLogo -NoProfile -STA -WindowStyle Hidden -ExecutionPolicy Bypass -File """ & folder & "\open-main.ps1"""
If WScript.Arguments.Count > 0 Then
  If WScript.Arguments.Count <> 1 Or WScript.Arguments(0) <> "-Portal" Then WScript.Quit 2
  command = command & " -Portal"
End If
WScript.Quit shell.Run(command, 0, True)
