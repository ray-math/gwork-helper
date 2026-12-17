[CmdletBinding()]
param([string]$CertificatePath, [switch]$Check, [switch]$RememberEdge, [switch]$OfferOpen, [switch]$Wizard, [switch]$ChangePassword, [switch]$RenewCertificate, [ValidateSet('Remember','Forget')][string]$KlefDevice, [ValidateSet('Remember','Forget','Auto')][string]$WxsProtocol)

$ErrorActionPreference = 'Stop'
# Node can inherit a PowerShell 7 module path while starting Windows PowerShell.
Import-Module (Join-Path $PSHOME 'Modules\Microsoft.PowerShell.Security\Microsoft.PowerShell.Security.psd1') -ErrorAction Stop
if ($ChangePassword -or $RenewCertificate) {
    if ($Check -or $KlefDevice -or $WxsProtocol -or $RememberEdge -or $CertificatePath -or $OfferOpen) { throw 'INVALID_SETUP_OPTIONS' }
    $Wizard = $true
}
. (Join-Path $PSScriptRoot 'node-runtime.ps1')
$root = Split-Path $PSScriptRoot -Parent
$privateDir = Join-Path $root 'private'
$profileFile = Join-Path $privateDir 'profile.json'
$consentFile = Join-Path $privateDir 'consent.json'
$edgeFile = Join-Path $privateDir 'edge-profile.json'
$secretFile = Join-Path $privateDir 'login-secret.dpapi'
$origin = 'https://gwe.eduptl.kr'
$scope = 'independent-temporary-headless-context'

function Read-NeisSetupJson([string]$File) {
    if (Test-Path -LiteralPath $File) {
        try { return [IO.File]::ReadAllText($File) | ConvertFrom-Json -ErrorAction Stop }
        catch { throw '설정 파일을 읽을 수 없습니다. 기존 파일을 확인하세요.' }
    }
}

function New-NeisSetupJson([string]$File, $Document) {
    $bytes = [Text.Encoding]::UTF8.GetBytes(($Document | ConvertTo-Json -Depth 8))
    New-NeisSetupFile $File $bytes
}

function New-NeisSetupFile([string]$File, [byte[]]$bytes) {
    $user = [Security.Principal.WindowsIdentity]::GetCurrent().User
    $acl = [Security.AccessControl.FileSecurity]::new()
    $acl.SetOwner($user)
    $acl.SetAccessRuleProtection($true, $false)
    $acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($user, 'FullControl', 'Allow'))
    $stream = if ($PSVersionTable.PSEdition -eq 'Core') {
        [IO.FileSystemAclExtensions]::Create([IO.FileInfo]::new($File), 'CreateNew', 'Write', 'None', 4096, 'None', $acl)
    } else {
        [IO.FileStream]::new($File, [IO.FileMode]::CreateNew, [Security.AccessControl.FileSystemRights]::Write, 'None', 4096, 'None', $acl)
    }
    try { $stream.Write($bytes, 0, $bytes.Length) } finally { $stream.Dispose() }
}

. (Join-Path $PSScriptRoot 'setup-cert.ps1')
foreach ($itemPath in $privateDir,$profileFile,$consentFile,$edgeFile,$secretFile) {
    if ((Test-Path -LiteralPath $itemPath) -and ([IO.File]::GetAttributes($itemPath) -band [IO.FileAttributes]::ReparsePoint)) {
        throw '연결된 설정 경로를 사용할 수 없습니다. 본인의 로컬 폴더에 설치하세요.'
    }
}

$node = Resolve-NeisNode
$profile = Read-NeisSetupJson $profileFile
$owner = switch ($profile.schemaVersion) { 1 { $profile.profile.name } 2 { $profile.person.name } }
$consent = Read-NeisSetupJson $consentFile
$granted = @($consent.browserPermissions | Where-Object {
    $_.permission -ceq 'local-network-access' -and $_.origin -ceq $origin -and
    $_.scope -ceq $scope -and $_.reuseConsent -is [bool] -and $_.reuseConsent
}).Count -gt 0
$hasOwner = $owner -is [string] -and ![string]::IsNullOrWhiteSpace($owner)
$hasSecret = (Test-Path -LiteralPath $secretFile -PathType Leaf) -and (Get-Item -LiteralPath $secretFile).Length -gt 0
$hasPlaywright = Test-Path -LiteralPath (Join-Path $root 'node_modules/playwright/package.json') -PathType Leaf
$nodeVersion = & $node -p 'process.versions.node'
if ([version]$nodeVersion -lt [version]'22.13.0') { throw 'Node.js 22.13 이상이 필요합니다.' }
$edge = Read-NeisSetupJson $edgeFile
$dedicated = $edge.mode -ceq 'dedicated' -and $edge.sessionPermissions -is [bool] -and $edge.sessionPermissions
function Set-WxsAuto([bool]$Enabled) {
    if ($edge.wxsAuto -is [bool] -and $edge.wxsAuto -eq $Enabled) { return }
    $edge | Add-Member -Force -MemberType NoteProperty -Name wxsAuto -Value $Enabled
    $temp = Join-Path $privateDir ([guid]::NewGuid().ToString('N')+'.tmp')
    New-NeisSetupJson $temp $edge
    [IO.File]::Replace($temp,$edgeFile,[NullString]::Value)
}
if ($WxsProtocol) {
    # Configuration runs before first login or with the dedicated profile closed.
    if (!$dedicated -or !$hasOwner -or $Check -or $Wizard -or $KlefDevice -or $CertificatePath -or $OfferOpen -or $RememberEdge) { throw 'DEDICATED_SETUP_REQUIRED' }
    if ($WxsProtocol -eq 'Auto') { Set-WxsAuto $true; return }
    if ($WxsProtocol -eq 'Remember') {
        $exe=Join-Path ([Environment]::GetFolderPath('ProgramFilesX86')) 'kedu\WXSClient.exe'
        $command=(Get-Item 'Registry::HKEY_CLASSES_ROOT\wxsclient\shell\open\command').GetValue('')
        $signature=Get-AuthenticodeSignature -LiteralPath $exe
        if ($command -ine ('"'+$exe+'" "%1"') -or $signature.Status -ne 'Valid' -or $signature.SignerCertificate.Subject -notmatch '^CN="?HANDYSOFT[ ,]') {throw 'WXS_HANDLER_UNVERIFIED'}
    }
    $script=Join-Path $PSScriptRoot 'headless-session.cjs'
    $dir=& $node $script wxs-profile
    if ($LASTEXITCODE -or !$dir) {throw 'DEDICATED_SETUP_REQUIRED'}
    Import-Module (Join-Path $PSHOME 'Modules\CimCmdlets\CimCmdlets.psd1') -ErrorAction Stop
    if (Get-CimInstance Win32_Process -Filter "Name='msedge.exe'" | Where-Object {$_.CommandLine -and $_.CommandLine.Contains($dir)}) {throw 'CLOSE_GWORK_EDGE'}
    & $node $script wxs-profile $WxsProtocol
    if ($LASTEXITCODE) {throw 'WXS_PREFERENCE_FAILED'}
    Set-WxsAuto ($WxsProtocol -eq 'Remember')
    return
}
if ($KlefDevice) {
    if (!$dedicated -or !$granted -or $Check -or $Wizard -or $CertificatePath -or $OfferOpen -or $RememberEdge) { throw 'DEDICATED_SETUP_REQUIRED' }
    $site='https://klef.gwe.go.kr'
    $rules=@($consent.browserPermissions | Where-Object {
        !($_.origin -ceq $site -and $_.permission -ceq 'loopback-network' -and $_.scope -ceq 'dedicated-edge')
    })
    if ($KlefDevice -eq 'Remember') {
        $rules+=@{origin=$site;permission='loopback-network';scope='dedicated-edge';reuseConsent=$true;grantedOn=(Get-Date -Format yyyy-MM-dd)}
    }
    $consent.browserPermissions=$rules
    $tmp=Join-Path $privateDir ([guid]::NewGuid().ToString('N')+'.tmp')
    New-NeisSetupJson $tmp $consent
    [IO.File]::Replace($tmp,$consentFile,[NullString]::Value)
    return
}
if ($Check) {
    [ordered]@{
        configured = $hasOwner -and $granted -and $hasSecret -and $hasPlaywright
        profile = $hasOwner
        consent = $granted
        passwordFile = $hasSecret
        playwright = $hasPlaywright
        loginTested = $false
        rememberEdge = $dedicated
    } | ConvertTo-Json -Compress
    return
}

if (!$dedicated -and (Test-Path -LiteralPath $edgeFile)) { throw '전용 프로필 설정을 확인하세요.' }
if ($RememberEdge) {
    if (!$hasOwner -or !$granted -or !$hasSecret) { throw '먼저 기본 설정을 완료하세요.' }
    if (!$dedicated) { New-NeisSetupJson $edgeFile @{mode='dedicated'; sessionPermissions=$true} }
    Write-Host '다음 실행부터 도우미 전용 Edge 프로필을 재사용합니다.'
    return
}
if (!$hasOwner -and (Test-Path -LiteralPath $profileFile)) { throw '기존 프로필의 성명을 확인하세요.' }
if (!$granted -and (Test-Path -LiteralPath $consentFile)) { throw '기존 동의 파일에 업무포털 권한이 없습니다. 기존 파일을 보존하고 중단합니다.' }
if ($Wizard) {
    if (!$hasPlaywright) { throw 'Playwright 설치를 먼저 완료하세요.' }
    $invalidSecret = $false
    if ($hasSecret) {
        try {
            $probe = ConvertTo-SecureString -String ([IO.File]::ReadAllText($secretFile)) -ErrorAction Stop
            try { $invalidSecret = !$probe.Length } finally { $probe.Dispose() }
        } catch { $invalidSecret = $true }
        if ($invalidSecret) { $hasSecret = $false }
    }
    if ($invalidSecret -and !$ChangePassword -and !$RenewCertificate) {
        throw '저장된 인증 정보를 이 Windows 계정에서 확인하지 못했습니다. 원래 계정을 확인하거나 암호 변경을 요청하세요.'
    }
    if ($hasOwner -and $granted -and $hasSecret -and !$ChangePassword -and !$RenewCertificate) {
        & $node (Join-Path $PSScriptRoot 'setup-check.cjs')
        exit $LASTEXITCODE
    }
    . (Join-Path $PSScriptRoot 'setup-ui.ps1')
    $selection = Show-GworkSetup
    if (!$selection) { exit 2 }
    $CertificatePath = $selection.File
    $choice = $selection.Choice
} elseif (!$hasOwner -and !$CertificatePath) {
    $files = @(Get-GworkCertificates)
    if ($files.Count -eq 1) { $CertificatePath = $files[0].File }
    else { $CertificatePath = (Read-Host '본인 서명용 공개 인증서 파일 경로(.cer)').Trim().Trim('"') }
    if (!$CertificatePath) { throw '공개 인증서를 선택하지 않았습니다.' }
}
if ($CertificatePath) {
    $current = Get-GworkCertificate $CertificatePath
    $selected = $current.Owner
    if ($hasOwner -and $selected -cne $owner) { throw '기존 프로필과 인증서 성명이 다릅니다. 다른 사용자로 바꾸려면 개인정보 초기화 후 다시 설치하세요.' }
    if ($Wizard -and ($selection.Owner -cne $selected -or $selection.Id -cne $current.Id)) { throw '선택 후 인증서가 변경됐습니다. 다시 확인하세요.' }
    $owner = $selected
}
$firstSetup = !$granted -or !$hasOwner
if ($firstSetup -and !$Wizard) {
    Write-Host "서명 인증서 소유자 '$owner' 님의 이름을 이 PC에 저장합니다."
    Write-Host "인증 프로그램 연결을 위해 $origin 에 실행 중 로컬 네트워크 접근을 허용합니다. 특정 포트에 한정되지 않습니다."
    Write-Host 'Y  전용 Edge 사용에 동의합니다. 사이트 설정과 방문 기록은 남고 시작할 때 쿠키는 지웁니다.'
    if (!$dedicated) { Write-Host 'T  같은 인증 연결에 동의하고 매번 임시 Edge를 사용합니다.' }
    $choice = Read-Host '본인 확인 후 동의할 항목을 입력하세요. 그 외 입력은 취소합니다'
    if ($choice -ne 'Y' -and ($dedicated -or $choice -ne 'T')) { throw '설정을 취소했습니다.' }
}
if (!$hasPlaywright) {
    Push-Location -LiteralPath $root
    try {
        & pnpm.cmd install --frozen-lockfile --ignore-scripts
        if ($LASTEXITCODE -ne 0) { throw 'Playwright 설치에 실패했습니다.' }
    } finally { Pop-Location }
}
if ($firstSetup -or ($Wizard -and !$dedicated)) {
    $null = [IO.Directory]::CreateDirectory($privateDir)
    if ($choice -eq 'Y' -and !$dedicated) { New-NeisSetupJson $edgeFile @{mode='dedicated'; sessionPermissions=$true; wxsAuto=[bool]$Wizard} }
    elseif ($Wizard -and $dedicated -and $null -eq $edge.wxsAuto) { Set-WxsAuto $true }
    if (!$hasOwner) { New-NeisSetupJson $profileFile @{ schemaVersion=2; person=@{ name=$owner }; certificate=@{id=$current.Id;expires=$current.Expires;displayName=$current.DisplayName} } }
    if (!$granted) {
        New-NeisSetupJson $consentFile @{ schemaVersion=1; browserPermissions=@(@{
            grantedOn=(Get-Date -Format yyyy-MM-dd); permission='local-network-access'; origin=$origin
            scope=$scope; reuseConsent=$true; evidence='setup-neis local confirmation'
        }) }
    }
}
if ($Wizard -and $hasOwner -and $CertificatePath) {
    $profile | Add-Member -Force -MemberType NoteProperty -Name certificate -Value @{id=$current.Id;expires=$current.Expires;displayName=$current.DisplayName}
    $updated=Join-Path $privateDir ([guid]::NewGuid().ToString('N')+'.tmp')
    New-NeisSetupJson $updated $profile
    [IO.File]::Replace($updated,$profileFile,[NullString]::Value)
}
if ($Wizard -and $selection.Cipher) {
    # Write with a fresh user-only ACL. Verify DPAPI before replacing an existing file.
    $tmp = Join-Path $privateDir ([guid]::NewGuid().ToString('N')+'.dpapi')
    try {
        New-NeisSetupFile $tmp $selection.Cipher
        $probe = ConvertTo-SecureString -String ([IO.File]::ReadAllText($tmp)) -ErrorAction Stop
        try { if (!$probe.Length) { throw '암호 저장을 확인하지 못했습니다.' } } finally { $probe.Dispose() }
        if ([IO.File]::Exists($secretFile)) {
            # ReplaceFile retains the destination DACL. Change only its access
            # rules, never the owner or audit policy (which requires elevation).
            $access = [Security.AccessControl.FileSecurity]::new()
            $access.SetAccessRuleProtection($true,$false)
            $sid = [Security.Principal.WindowsIdentity]::GetCurrent().User
            $access.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($sid,'FullControl','Allow'))
            if ($PSVersionTable.PSEdition -eq 'Core') {
                [IO.FileSystemAclExtensions]::SetAccessControl([IO.FileInfo]::new($secretFile),$access)
            } else { [IO.File]::SetAccessControl($secretFile,$access) }
            $backup = Join-Path $privateDir ([guid]::NewGuid().ToString('N')+'.dpapi')
            [IO.File]::Replace($tmp,$secretFile,$backup)
            [IO.File]::Delete($backup)
        } else { [IO.File]::Move($tmp,$secretFile) }
    } finally {
        [Array]::Clear($selection.Cipher,0,$selection.Cipher.Length)
        if ([IO.File]::Exists($tmp)) { [IO.File]::Delete($tmp) }
    }
} elseif (!$hasSecret) {
    if ($Wizard) { throw '암호를 입력하세요.' }
    & powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot 'login-secret.ps1') -Action set
    if ($LASTEXITCODE -ne 0) { throw '암호 등록에 실패했습니다.' }
}
$notes = @()
& (Join-Path $PSScriptRoot 'install-neis-skill.ps1') -WarningVariable skillWarning
if ($skillWarning) { $notes += '기존 Codex 스킬을 유지했습니다. 설치 폴더에서 사용하세요.' }
if (($Wizard -or ($OfferOpen -and $firstSetup)) -and (Test-Path -LiteralPath (Join-Path $PSScriptRoot 'gwork-shell.ps1'))) {
    try { $null = & (Join-Path $PSScriptRoot 'gwork-shell.ps1') -Shortcut }
    catch { $notes += '바로가기를 만들지 못했습니다. 설치 폴더에서 실행하세요.'; Write-Warning '바탕화면 바로가기를 만들지 못했습니다. 기존 바로가기는 그대로 둡니다.' }
}
if ($Wizard) {
    $resultCode = Complete-GworkSetup
    exit $resultCode
}
Write-Host '설정이 완료됐습니다. 첫 로그인 때 인증서 암호가 맞는지 확인합니다.'
if ($OfferOpen -and ($firstSetup -or !$hasSecret) -and (Read-Host '지금 나이스에 로그인하려면 Y, 나중에 하려면 Enter를 누르세요') -eq 'Y') {
    & (Join-Path $PSScriptRoot 'open-main.ps1')
}
