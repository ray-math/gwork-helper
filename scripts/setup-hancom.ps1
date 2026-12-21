$ErrorActionPreference = 'Stop'
function Test-HancomConverter {
    $result = & (Join-Path $PSScriptRoot 'convert-hanword.ps1') -Check | ConvertFrom-Json
    return $result.available -eq $true
}
if (Test-HancomConverter) { return }

$url = 'https://cdn.hancom.com/pds/hnc/FNT/HWPX_converter.zip'
$digest = '1CCA64F469D33807DA3BA5D73FD093FFB2E6FA13A7B9DAA8AF012A09ADD02CA9'
$dir = Join-Path ([IO.Path]::GetTempPath()) ([guid]::NewGuid().ToString('N'))
$null = New-Item -ItemType Directory -Path $dir
try {
    $zip = Join-Path $dir 'converter.zip'
    $exe = Join-Path $dir 'HwpxConverter-setup-1.0.0.95.exe'
    Invoke-WebRequest -Uri $url -Headers @{Referer='https://www.hancom.com/'} -MaximumRedirection 0 -OutFile $zip -UseBasicParsing -TimeoutSec 90
    if ((Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash -ne $digest) {
        throw '한컴 설치 파일이 변경되었거나 손상되었습니다.'
    }
    Expand-Archive -LiteralPath $zip -DestinationPath $dir
    $signature = Get-AuthenticodeSignature -LiteralPath $exe
    if ($signature.Status -ne 'Valid' -or $signature.SignerCertificate.Subject -notmatch '^CN=HANCOM INC\.,') {
        throw '한컴 설치 파일의 서명을 확인할 수 없습니다.'
    }
    $process = Start-Process -FilePath $exe -ArgumentList '/SILENT','/NORESTART' -WindowStyle Hidden -WorkingDirectory $dir -Wait -PassThru
    if ($process.ExitCode -ne 0) { throw "한컴 설치 종료 코드 $($process.ExitCode)" }
    if (!(Test-HancomConverter)) { throw '설치 후 변환기를 찾을 수 없습니다.' }
} finally {
    Remove-Item -LiteralPath $zip,$exe -Force -ErrorAction SilentlyContinue
    try { [IO.Directory]::Delete($dir) } catch { Write-Warning "임시 폴더를 삭제하지 못했습니다. $dir" }
}

