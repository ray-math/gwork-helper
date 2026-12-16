[CmdletBinding()]
param([Parameter(Mandatory)][ValidateSet('Install','Update','Check','Reset','Remove')]$Action,[string]$Repository,[switch]$Apply,[string]$Target)
$ErrorActionPreference='Stop'
$root=Split-Path $PSScriptRoot -Parent
$bundle=$root
if($Target){
 if($Action -ne 'Update' -or !(Test-Path -LiteralPath $Target -PathType Container)){throw '기존 설치 폴더가 필요합니다.'}
 $root=(Get-Item -LiteralPath $Target).FullName
 if((Get-Item -LiteralPath $root).Attributes -band [IO.FileAttributes]::ReparsePoint){throw '연결된 설치 폴더입니다.'}
}
if($Action -eq 'Install'){$root=Join-Path $env:LOCALAPPDATA 'Programs\GworkHelper'}
$source=Join-Path $root '.gwork-source'
if($Action -notin 'Install','Check'){
 . (Join-Path $PSScriptRoot 'node-runtime.ps1')
 $node=Resolve-NeisNode
 $manager=Join-Path $PSScriptRoot 'manage.cjs'
}
if($Action -in 'Reset','Remove'){
 if(!$Apply){Write-Output '전용 Edge를 닫으세요. 로그인 설정, 전용 프로필과 학습 기록을 지웁니다. Remove는 프로그램도 지웁니다. 문서와 원본 인증서는 남습니다. 실행하려면 -Apply를 추가하세요.';return}
 & $node $manager $Action
 if($LASTEXITCODE){throw '초기화 미완료. 전용 창 및 변경된 파일을 확인하세요.'}
 if($Action -eq 'Remove'){
  $homeDir=if($env:CODEX_HOME){$env:CODEX_HOME}else{Join-Path $env:USERPROFILE '.codex'}
  $skill=Join-Path $homeDir 'skills\gwork-helper\SKILL.md'
  if(Test-Path -LiteralPath $skill){
   $text=[IO.File]::ReadAllText($skill)
   if($text.Contains('<!-- managed by gwork-helper/install-neis-skill.ps1 -->') -and $text.Contains("루트는 $root 이다")){Remove-Item -LiteralPath $skill}
  }
  foreach($name in 'Gwork.lnk','Gwork 바로열기.lnk',('나이스'+' 바로 열기.lnk')){
   $link=Join-Path ([Environment]::GetFolderPath('DesktopDirectory')) $name
   if(Test-Path -LiteralPath $link){
    $a=(New-Object -ComObject WScript.Shell).CreateShortcut($link).Arguments
    if($a.Contains('"' + $PSScriptRoot + '\open-quiet.vbs"') -or $a.Contains('"'+$PSScriptRoot+'\open-main.ps1"')){Remove-Item -LiteralPath $link}
   }
  }
  if(Test-Path -LiteralPath $source){Remove-Item -LiteralPath $source}
 }
 Write-Output "$Action 완료"
 return
}
if(Test-Path -LiteralPath $source){
 $saved=[IO.File]::ReadAllText($source).Trim()
 if($Repository -and $Repository -ne $saved){throw '기존 배포처와 다릅니다.'}
 $Repository=$saved
}
function Complete-GworkUpdate {
 & powershell.exe -NoProfile -STA -ExecutionPolicy Bypass -File (Join-Path $root 'scripts\install-gwork.ps1') -PrepareOnly
 if($LASTEXITCODE){throw '파일 갱신 후 실행 환경 준비 실패. Update를 다시 실행하세요.'}
}
if($Target){
 $version=(Get-Content -LiteralPath (Join-Path $bundle 'distribution.json') -Raw -Encoding UTF8|ConvertFrom-Json).version
 $old=(Get-Content -LiteralPath (Join-Path $root 'distribution.json') -Raw -Encoding UTF8|ConvertFrom-Json).version
 if([version]$old -ge [version]$version){throw '기존 버전보다 새 배포본을 선택하세요.'}
 & $node $manager Update $bundle $root
 if($LASTEXITCODE){throw '이전 중단. 전용 창과 설치 폴더를 확인하세요.'}
 if($Repository -and !(Test-Path -LiteralPath $source) -and $Repository -match '^[\w-]+/[\w.-]+$'){[IO.File]::WriteAllText($source,$Repository)}
 Complete-GworkUpdate
 Write-Output "Gwork $version 완료"
 return
}
if(!$Repository -and $Action -in 'Check','Update'){$Repository='ray-math/gwork-helper'}
if($Repository -notmatch '^[a-zA-Z0-9][a-zA-Z0-9-]*/[a-zA-Z0-9][a-zA-Z0-9_.-]*$'){throw 'GitHub owner/repo 필요'}
if($Action -eq 'Install' -and (Test-Path -LiteralPath $root)){throw '기존 설치에서 Update를 실행하세요.'}
[Net.ServicePointManager]::SecurityProtocol=[Net.SecurityProtocolType]::Tls12
$r=Invoke-RestMethod "https://api.github.com/repos/$Repository/releases/latest"
if($r.tag_name -cnotmatch '^v(\d+\.\d+\.\d+)$'){throw '릴리즈 버전 오류'}
$version=$Matches[1]
if($Action -in 'Update','Check'){
 $old=(Get-Content -LiteralPath (Join-Path $root 'distribution.json') -Raw -Encoding UTF8 | ConvertFrom-Json).version
 if([version]$old -ge [version]$version){
  if($Action -eq 'Update'){Complete-GworkUpdate}
  Write-Output "현재 버전 $old";return
 }
 if($Action -eq 'Check'){Write-Output "Gwork $old → $version 업데이트 가능 https://github.com/$Repository/releases/latest";return}
}
$a=@($r.assets | Where-Object name -eq 'gwork-helper.zip')
$url="https://github.com/$Repository/releases/download/v$version/gwork-helper.zip"
if($a.Count -ne 1 -or $a[0].browser_download_url -ne $url -or $a[0].digest -notmatch '^sha256:[0-9a-f]{64}$'){throw '배포 파일 확인 실패'}
$tmp=Join-Path ([IO.Path]::GetTempPath()) ([guid]::NewGuid().ToString('N'))
$null=New-Item -ItemType Directory -Path $tmp
try{
 $zip=Join-Path $tmp 'release.zip'
 Invoke-WebRequest $url -OutFile $zip -UseBasicParsing
 if(('sha256:'+(Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash) -ne $a[0].digest){throw '해시 불일치'}
 Add-Type -AssemblyName System.IO.Compression.FileSystem
 $archive=[IO.Compression.ZipFile]::OpenRead($zip)
 try{foreach($e in $archive.Entries){if($e.FullName -notmatch '^gwork-helper/([a-z0-9_-][a-z0-9_.-]*/)*[a-z0-9_-][a-z0-9_.-]*$'){throw '잘못된 경로'}}}finally{$archive.Dispose()}
 [IO.Compression.ZipFile]::ExtractToDirectory($zip,$tmp)
 $stage=Join-Path $tmp 'gwork-helper'
 if((Get-Content -LiteralPath (Join-Path $stage 'distribution.json') -Raw -Encoding UTF8 | ConvertFrom-Json).version -ne $version){throw '버전 불일치'}
 if($Action -eq 'Install'){
  $null=[IO.Directory]::CreateDirectory((Split-Path $root -Parent))
  [IO.Directory]::Move($stage,$root)
 }else{
  & $node (Join-Path $stage 'scripts/manage.cjs') Update $stage $root
  if($LASTEXITCODE){throw '업데이트 중단. 전용 창과 변경된 파일을 확인하세요.'}
 }
 if(!(Test-Path -LiteralPath $source)){[IO.File]::WriteAllText($source,$Repository)}
}finally{
 if((Split-Path $tmp -Leaf) -match '^[a-f0-9]{32}$' -and [IO.Path]::GetFullPath($tmp).StartsWith([IO.Path]::GetTempPath())){Remove-Item -LiteralPath $tmp -Recurse -Force}
}
if($Action -eq 'Update'){Complete-GworkUpdate;Write-Output "Gwork $version 완료";return}
& powershell.exe -NoProfile -STA -ExecutionPolicy Bypass -File (Join-Path $root 'scripts\install-gwork.ps1')
if($LASTEXITCODE){throw '프로그램 파일 적용 후 설치가 끝나지 않았습니다. 설치 폴더에서 설치를 다시 실행하세요.'}
Write-Output "Gwork $version 완료"
