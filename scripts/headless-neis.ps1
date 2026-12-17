$ErrorActionPreference = 'Stop'
if ($args[0] -eq 'lookup') { $env:NEIS_LOOKUP_AT = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() }
# Only a single explicit connect-and-read can resume after local enrollment.
# The wizard already checks login. Never reconnect or replay a write here.
if ($args.Count -eq 3 -and $args[0] -ceq 'lookup' -and $args[2] -ceq '--connect' -and
    $args[1] -cmatch '^(?!-)(?=.*\S)[^\x00-\x1f]{1,64}$') {
    $root = Split-Path $PSScriptRoot -Parent
    function Test-GworkEnrollment {
        foreach ($item in 'private/profile.json','private/consent.json','private/login-secret.dpapi','node_modules/playwright/package.json') {
            if (![IO.File]::Exists((Join-Path $root $item))) { return $false }
        }
        return $true
    }
    if (!(Test-GworkEnrollment)) {
        $gate = [Threading.Mutex]::new($false,'Local\GworkFirstLookup')
        $owned = $false
        try {
            try { $owned=$gate.WaitOne(0) } catch [Threading.AbandonedMutexException] { $owned=$true }
            if (!$owned) { '{"ok":false,"code":"SETUP_IN_PROGRESS"}'; exit 1 }
            if (!(Test-GworkEnrollment)) {
                & powershell.exe -NoLogo -NoProfile -STA -WindowStyle Hidden -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot 'install-gwork.ps1') | Out-Null
                $result=$LASTEXITCODE
                if ($result -ne 0 -or !(Test-GworkEnrollment)) {
                    $code=switch ($result) { 2 {'SETUP_CANCELLED'} 3 {'SETUP_LOGIN_UNCONFIRMED'} 4 {'SETUP_IN_PROGRESS'} default {'SETUP_REQUIRED'} }
                    @{ok=$false;code=$code} | ConvertTo-Json -Compress
                    exit 1
                }
            }
            $args=@('lookup',$args[1])
        } finally {
            if ($owned) { $gate.ReleaseMutex() }
            $gate.Dispose()
        }
    }
}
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
