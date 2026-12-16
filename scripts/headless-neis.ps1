$ErrorActionPreference = 'Stop'
if ($args[0] -eq 'lookup') { $env:NEIS_LOOKUP_AT = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() }
. (Join-Path $PSScriptRoot 'node-runtime.ps1')
$nodeRuntime = Resolve-NeisNode
$env:NEIS_POWERSHELL_EXE = if ([Environment]::ProcessPath) { [Environment]::ProcessPath } else { (Get-Process -Id $PID).Path }
if ($args -contains '--input=-') {
    $payload = $input | Out-String
    if ([string]::IsNullOrWhiteSpace($payload)) { throw 'INPUT_JSON_REQUIRED' }
    $OutputEncoding = [System.Text.UTF8Encoding]::new($false)
    $payload | & $nodeRuntime (Join-Path $PSScriptRoot 'headless-neis.cjs') @args
} else {
    & $nodeRuntime (Join-Path $PSScriptRoot 'headless-neis.cjs') @args
}
exit $LASTEXITCODE
