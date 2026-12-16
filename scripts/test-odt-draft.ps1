# Local Hancom validation only. Never attach to WXSClient or save a document.
param([Parameter(Mandatory)][string]$Path)
$ErrorActionPreference='Stop'
$file=Get-Item -LiteralPath $Path
if ($file.Extension -ine '.odt' -or $file.PSProvider.Name -ne 'FileSystem' -or $file.FullName.StartsWith('\\')) { throw 'LOCAL_ODT_REQUIRED' }
$check={
param($localPath)
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Windows.Forms
$clsid=[type]::GetTypeFromProgID('HWPCONTROL.HwpCtrlCtrl_ODT.1',$true).GUID
Add-Type -ReferencedAssemblies System.Windows.Forms -TypeDefinition @'
public class OdtHost : System.Windows.Forms.AxHost {
    public OdtHost(string id) : base(id) {}
    public object Editor() { CreateControl(); return GetOcx(); }
}
'@
function Get-CurrentShape($editor,$name) {
    $action=$editor.CreateAction($name)
    $shape=$action.CreateSet()
    [void]$action.GetDefault($shape)
    return $shape
}
$form=New-Object System.Windows.Forms.Form
try {
    $ctrl=[OdtHost]::new($clsid.ToString())
    $form.Controls.Add($ctrl)
    [void]$form.Handle
    [void]$ctrl.Handle
    $editor=$ctrl.Editor()
    [Windows.Forms.Application]::DoEvents()
    $timer=[Diagnostics.Stopwatch]::StartNew()
    if (!$editor.Open($localPath,'','readonly:true')) { throw 'ODT_OPEN_FAILED' }
    $ms=$timer.ElapsedMilliseconds
    $fields=$editor.GetFieldList(0,0).Split([char]2)
    $body=$editor.GetFieldText('본문').Trim()
    $recipient=$editor.GetFieldText('수신').Trim()
    if (!$body -or !$editor.MoveToField('본문',$true,$true,$false)) { throw 'ODT_BODY_REQUIRED' }
    $font=Get-CurrentShape $editor 'CharShape'
    $para=Get-CurrentShape $editor 'ParagraphShape'
    [ordered]@{
        ok=$true
        openMs=$ms
        fieldCount=$fields.Count
        hasTitle=[bool]$editor.GetFieldText('결재제목').Trim()
        internal=$(if ($recipient) { $recipient -eq '내부결재' })
        hasEnd=$body.EndsWith('끝.')
        firstParagraph=@{
            gulimChe=($font.Item('FaceNameHangul') -eq '굴림체')
            pt=$font.Item('Height')/100
            spacing=$para.Item('LineSpacing')
            percentage=($para.Item('LineSpacingType') -eq 0)
            hanging=($para.Item('Indentation') -lt 0)
        }
        serverVerified=$false
        autoSend=$null
    } | ConvertTo-Json -Compress
} finally { $form.Dispose() }
}
$shell=Join-Path $env:WINDIR 'SysWOW64\WindowsPowerShell\v1.0\powershell.exe'
$lines=& $shell -STA -NoProfile -NonInteractive -OutputFormat Text -Command $check -Args $file.FullName
$result=@($lines | Where-Object { $_ -like '{"ok":*' })
if ($LASTEXITCODE -ne 0 -or $result.Count -ne 1) { throw 'ODT_CHECK_FAILED' }
$result[0]
