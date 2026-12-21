[CmdletBinding(DefaultParameterSetName='Convert')]
param(
    [Parameter(Mandatory,ParameterSetName='Check')][switch]$Check,
    [Parameter(Mandatory,ParameterSetName='Convert')][string]$InputFile,
    [Parameter(Mandatory,ParameterSetName='Convert')][string]$OutputFile,
    [ValidateRange(10,600)][int]$TimeoutSeconds=90
)
$ErrorActionPreference='Stop'
$converter=$null
foreach($base in @(${env:ProgramFiles(x86)},$env:ProgramFiles,$env:ProgramW6432)){
    if(!$base){continue}
    $exe=Join-Path $base 'Hnc\HwpxConverter\HwpxConverter.exe'
    if([IO.File]::Exists($exe)){$converter=$exe;break}
}
if($Check){@{available=[bool]$converter}|ConvertTo-Json -Compress;return}

function Get-LocalDocumentPath([string]$Name,[string]$Extension){
    $path=$ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($Name)
    if($path -notmatch '^[a-z]:\\[^:"]+$' -or [IO.Path]::GetExtension($path) -ine $Extension){throw 'INVALID_LOCAL_DOCUMENT'}
    $dir=[IO.DirectoryInfo]::new([IO.Path]::GetDirectoryName($path))
    while($dir){
        if(!$dir.Exists -or ($dir.Attributes -band [IO.FileAttributes]::ReparsePoint)){throw 'UNSAFE_DOCUMENT_FOLDER'}
        $dir=$dir.Parent
    }
    return $path
}
function Get-DocumentDigest([string]$File) {
    $stream=[IO.File]::OpenRead($File)
    $algorithm=[Security.Cryptography.SHA256]::Create()
    try { return [BitConverter]::ToString($algorithm.ComputeHash($stream)).Replace('-','') }
    finally { $algorithm.Dispose(); $stream.Dispose() }
}
function Invoke-HancomCopy {
    if(!$converter){throw 'HANCOM_CONVERTER_REQUIRED'}
    $p=[Diagnostics.Process]::new()
    try{
        $info=$p.StartInfo
        $info.FileName=$converter
        $info.Arguments='"'+$copy+'" "'+$candidate+'"'
        $info.WorkingDirectory=$scratch
        $info.UseShellExecute=$false
        $info.CreateNoWindow=$true
        $info.WindowStyle='Hidden'
        foreach($key in 'TEMP','TMP','TMPDIR'){$info.EnvironmentVariables[$key]=$scratch}
        [void]$p.Start()
        if(!$p.WaitForExit($TimeoutSeconds*1000)){
            if(!$p.HasExited){$p.Kill();[void]$p.WaitForExit(3000)}
            throw 'HANCOM_CONVERSION_TIMEOUT'
        }
        if($p.ExitCode -ne 0 -or ![IO.File]::Exists($candidate)){throw 'HANCOM_CONVERSION_FAILED'}
    }finally{$p.Dispose()}
}
function Assert-HwpxCopy {
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $zip=[IO.Compression.ZipFile]::OpenRead($candidate)
    try{
        $names=@{}
        $settings=[Xml.XmlReaderSettings]::new()
        $settings.DtdProcessing='Prohibit'
        $settings.XmlResolver=$null
        $settings.MaxCharactersInDocument=33554432
        foreach($part in $zip.Entries){
            $name=$part.FullName
            if($names[$name] -or $name -match '(^/|\\|(^|/)\.\.(/|$))'){throw 'INVALID_HWPX_PACKAGE'}
            $names[$name]=$true
            if($name -notmatch '\.(xml|hpf)$'){continue}
            $stream=$part.Open()
            try{
                $reader=[Xml.XmlReader]::Create($stream,$settings)
                try{
                    [void]$reader.MoveToContent()
                    if($name -eq 'Contents/section0.xml' -and $reader.LocalName -ne 'sec'){throw 'INVALID_HWPX_SECTION'}
                    while($reader.Read()){}
                }finally{$reader.Dispose()}
            }finally{$stream.Dispose()}
        }
        foreach($part in 'Contents/header.xml','Contents/section0.xml','Contents/content.hpf','mimetype'){
            if(!$zip.GetEntry($part)){throw 'INCOMPLETE_HWPX_PACKAGE'}
        }
    }finally{$zip.Dispose()}
}

$source=Get-LocalDocumentPath $InputFile '.hwp'
$output=Get-LocalDocumentPath $OutputFile '.hwpx'
if(Test-Path -LiteralPath $output){throw 'OUTPUT_EXISTS'}
if([IO.File]::GetAttributes($source) -band [IO.FileAttributes]::ReparsePoint){throw 'UNSAFE_INPUT_FILE'}
$scratch=Join-Path ([IO.Path]::GetDirectoryName($output)) ('.gwork-'+[guid]::NewGuid().ToString('N'))
$copy=Join-Path $scratch 'source.hwp'
$candidate=Join-Path $scratch 'converted.hwpx'
$lock=[IO.File]::OpenRead($source)
$created=$false
try{
    [void](New-Item -Path $scratch -ItemType Directory)
    $created=$true
    $hash=Get-DocumentDigest $source
    [IO.File]::Copy($source,$copy)
    if((Get-DocumentDigest $copy) -ne $hash){throw 'INPUT_COPY_CHANGED'}
    Invoke-HancomCopy
    if((Get-DocumentDigest $copy) -ne $hash){throw 'INPUT_COPY_CHANGED'}
    if([IO.File]::GetAttributes($candidate) -band [IO.FileAttributes]::ReparsePoint){throw 'UNSAFE_OUTPUT_FILE'}
    Assert-HwpxCopy
    $digest=Get-DocumentDigest $candidate
    [IO.File]::Move($candidate,$output)
    if((Get-DocumentDigest $output) -ne $digest){throw 'OUTPUT_CHANGED'}
}finally{
    $lock.Dispose()
    if($created -and [IO.Directory]::Exists($scratch)){
        if([IO.File]::GetAttributes($scratch) -band [IO.FileAttributes]::ReparsePoint){throw 'UNSAFE_CONVERSION_FOLDER'}
        foreach($f in [IO.Directory]::GetFiles($scratch)){
            if([IO.Path]::GetFileName($f) -notmatch '\A(source\.hwp|converted\.hwpx|OWPMLConverterLib\.dll|OXM[0-9a-f]{1,4}\.tmp)\z'){continue}
            $attributes=[IO.File]::GetAttributes($f)
            if($attributes -band [IO.FileAttributes]::ReparsePoint){continue}
            if($attributes -band [IO.FileAttributes]::ReadOnly){
                [IO.File]::SetAttributes($f,($attributes -band (-bnot [IO.FileAttributes]::ReadOnly)))
            }
            [IO.File]::Delete($f)
        }
        if(![IO.Directory]::GetFileSystemEntries($scratch).Length){[IO.Directory]::Delete($scratch)}
    }
}
@{ok=$true;sha256=$digest;verified='package_xml'}|ConvertTo-Json -Compress
