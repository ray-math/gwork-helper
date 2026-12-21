[CmdletBinding()]
param([switch]$Check)

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'node-runtime.ps1')
$root = Split-Path $PSScriptRoot -Parent
$manifest = [IO.File]::ReadAllText((Join-Path $root 'package.json')) | ConvertFrom-Json
$expected = $manifest.dependencies.playwright
$lowMemory = $false

function Get-GworkNodeVersion {
    try {
        $node = Resolve-NeisNode
        $version = & $node -p process.versions.node
        if ($LASTEXITCODE -eq 0) { return [version]$version }
    } catch { return $null }
}
function Invoke-GworkInstall([string]$Exe, [string[]]$Arguments) {
    # PowerShell 5 treats native stderr warnings as errors even on success.
    $ErrorActionPreference = 'Continue'
    & $Exe @Arguments *> $null
    return $? -and $LASTEXITCODE -eq 0
}
function Find-GworkTool([string]$Name) {
    $cmd = Get-Command $Name -CommandType Application -ErrorAction SilentlyContinue
    if ($cmd) { return $cmd.Source }
    if ($Name -eq 'pnpm.cmd') {
        $fallback = Join-Path $env:USERPROFILE '.cache\codex-runtimes\codex-primary-runtime\dependencies\bin\fallback\pnpm.cmd'
        if ([IO.File]::Exists($fallback)) { return $fallback }
    }
}
function Test-GworkDocumentPython {
    $python = Get-Command python.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    if (!$python -or $python.Source -match '\\Microsoft\\WindowsApps\\python.exe$') { return $false }
    try {
        & $python.Source -I -B -c 'import sys,zipfile,xml.dom.minidom;sys.exit(sys.version_info < (3,10))' *> $null
        return $LASTEXITCODE -eq 0
    } catch { return $false }
}
function Test-GworkPlaywright {
    if ($version -lt $minimum) { return $false }
    try {
        $file = Join-Path $root 'node_modules\playwright\package.json'
        if (!$expected -or ([IO.File]::ReadAllText($file) | ConvertFrom-Json).version -cne $expected) { return $false }
        # Resolve this installation only. Never let a parent node_modules mask a broken copy.
        $probe = "try{const c=require(process.argv[1]).chromium;if(typeof c?.launchPersistentContext!=='function'||typeof c.launch!=='function')process.exit(2)}catch{process.exit(3)}"
        $node = Resolve-NeisNode
        $ErrorActionPreference = 'Continue'
        & $node -e $probe (Split-Path $file -Parent) *> $null
        if ($LASTEXITCODE -in -1073741801,-1073741523) { $script:lowMemory = $true }
        return $LASTEXITCODE -eq 0
    } catch { return $false }
}

$version = Get-GworkNodeVersion
$minimum = [version]'22.13.0'
if ($Check) {
    $installed = Test-GworkPlaywright
    $pythonReady = Test-GworkDocumentPython
    $converter = Join-Path $PSScriptRoot 'convert-hanword.ps1'
    $hancomReady = $false
    if (Test-Path -LiteralPath $converter -PathType Leaf) {
        $hancomReady = (& $converter -Check | ConvertFrom-Json).available -eq $true
    }
    [ordered]@{
        ready = $version -ge $minimum -and $installed
        nodeVersion = [string]$version
        pnpm = [bool](Find-GworkTool 'pnpm.cmd')
        npm = [bool](Find-GworkTool 'npm.cmd')
        playwright = $installed
        pythonReady = $pythonReady
        converterReady = $hancomReady
        hwpReadReady = $pythonReady -and $hancomReady
    } | ConvertTo-Json -Compress
    return
}

if ($version -lt $minimum) {
    $winget = Find-GworkTool 'winget.exe'
    if ($winget -and !$env:NEIS_NODE_EXE) {
        if (Invoke-GworkInstall $winget @('install','--id','OpenJS.NodeJS.LTS','--exact','--source','winget','--scope','user','--silent','--disable-interactivity','--accept-package-agreements','--accept-source-agreements')) {
            $env:Path = [Environment]::GetEnvironmentVariable('Path','User')+';'+$env:Path
            $version = Get-GworkNodeVersion
        }
    }
    if ($version -lt $minimum) {
        throw 'Node.js 자동 준비에 실패했습니다. nodejs.org에서 Node.js LTS 22.13 이상을 설치하고 앱을 다시 여세요. 기존 버전이 있으면 PATH 또는 NEIS_NODE_EXE를 확인하세요.'
    }
}
if (Test-GworkPlaywright) { return }
if ($lowMemory) { throw '실행에 필요한 메모리를 확보하지 못했습니다. 사용하지 않는 앱을 닫고 다시 시도하세요.' }
$pnpm = Find-GworkTool 'pnpm.cmd'
$npm = Find-GworkTool 'npm.cmd'
if (!$pnpm -and !$npm) { throw 'pnpm과 npm을 찾지 못했습니다. Node.js LTS 설치 시 npm을 포함한 뒤 다시 실행하세요.' }
$ca = $env:NODE_USE_SYSTEM_CA
$ci = $env:CI
$oldPath = $env:Path
Push-Location -LiteralPath $root
try {
    $env:Path = (Split-Path (Resolve-NeisNode) -Parent)+';'+$oldPath
    $env:NODE_USE_SYSTEM_CA = '1'
    $env:CI = 'true'
    $install = @('install','--frozen-lockfile','--ignore-scripts','--ignore-workspace')
    if (Test-Path -LiteralPath (Join-Path $root 'node_modules\playwright')) { $install += '--force' }
    if ($pnpm -and (Invoke-GworkInstall $pnpm $install) -and (Test-GworkPlaywright)) { return }
    if ($npm -and !$lowMemory) {
        $fallback = @('exec','--yes','--ignore-scripts','--registry=https://registry.npmjs.org/','--package=pnpm@10.15.1','--','pnpm')
        if ((Invoke-GworkInstall $npm ($fallback + $install)) -and (Test-GworkPlaywright)) { return }
    }
    if ($lowMemory) { throw '설치 후 메모리 부족으로 실행을 확인하지 못했습니다. 사용하지 않는 앱을 닫고 다시 시도하세요.' }
    throw 'Playwright를 설치하거나 불러오지 못했습니다. npm 저장소 연결과 폴더 쓰기 권한을 확인한 뒤 설치를 다시 요청하세요.'
} finally {
    Pop-Location
    $env:NODE_USE_SYSTEM_CA = $ca
    $env:CI = $ci
    $env:Path = $oldPath
}
