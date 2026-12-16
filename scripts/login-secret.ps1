param(
    [ValidateSet('status', 'set', 'internal-read')]
    [string]$Action = 'status',
    [switch]$Replace
)

$ErrorActionPreference = 'Stop'
$secretPath = Join-Path (Split-Path $PSScriptRoot -Parent) 'private\login-secret.dpapi'

function Write-Status {
    $item = Get-Item -LiteralPath $secretPath -ErrorAction SilentlyContinue
    [ordered]@{
        exists = ($null -ne $item)
        scope = 'WindowsCurrentUser'
        encrypted = $true
        updatedAt = $(if ($item) { $item.LastWriteTimeUtc.ToString('o') } else { $null })
    } | ConvertTo-Json -Compress
}

try {
    # pwsh 7 can pass an incompatible PSModulePath to Windows PowerShell 5.
    # Resolve the built-in modules from this process's own PSHOME explicitly.
    Import-Module (Join-Path $PSHOME 'Modules\Microsoft.PowerShell.Security\Microsoft.PowerShell.Security.psd1') -ErrorAction Stop
    Import-Module (Join-Path $PSHOME 'Modules\Microsoft.PowerShell.Management\Microsoft.PowerShell.Management.psd1') -ErrorAction Stop
    if ($Action -eq 'status') { Write-Status; exit 0 }
    if ($Action -eq 'set') {
        $exists = Test-Path -LiteralPath $secretPath
        if ($exists -and -not $Replace) {
            throw 'SECRET_EXISTS'
        }
        # The password enters only this local, masked terminal prompt.
        $secure = Read-Host 'Certificate password (hidden)' -AsSecureString
        if ($secure.Length -eq 0 -or $secure.Length -gt 4096) { $secure.Dispose(); throw 'SECRET_INVALID_LENGTH' }
        try { $encrypted = ConvertFrom-SecureString -SecureString $secure }
        finally { $secure.Dispose() }
        $null = New-Item -ItemType Directory -Path (Split-Path $secretPath -Parent) -Force
        if (-not $Replace) {
            $stream = [System.IO.File]::Open($secretPath, [System.IO.FileMode]::CreateNew)
            $stream.Dispose()
        } elseif (-not $exists) {
            $stream = [System.IO.File]::Open($secretPath, [System.IO.FileMode]::OpenOrCreate)
            $stream.Dispose()
        }
        # Disable inherited access before writing even the DPAPI ciphertext.
        $identity = [System.Security.Principal.WindowsIdentity]::GetCurrent().User
        $acl = New-Object System.Security.AccessControl.FileSecurity
        $acl.SetOwner($identity)
        $acl.SetAccessRuleProtection($true, $false)
        $rule = New-Object System.Security.AccessControl.FileSystemAccessRule($identity, 'FullControl', 'Allow')
        $acl.AddAccessRule($rule)
        Set-Acl -LiteralPath $secretPath -AclObject $acl
        [System.IO.File]::WriteAllText($secretPath, $encrypted, (New-Object System.Text.UTF8Encoding($false)))
        $encrypted = $null
        Write-Status
        exit 0
    }
    # This is an internal pipe interface, never an ordinary console command.
    # The marker prevents accidental use; Windows DPAPI is the security boundary.
    if (-not [Console]::IsOutputRedirected -or $env:NEIS_LOGIN_SECRET_PIPE -ne 'node-captured-pipe') {
        throw 'SECRET_INTERNAL_ONLY'
    }
    if (-not (Test-Path -LiteralPath $secretPath)) { throw 'SECRET_NOT_CONFIGURED' }
    $ciphertext = [System.IO.File]::ReadAllText($secretPath)
    $secure = ConvertTo-SecureString -String $ciphertext
    $pointer = [IntPtr]::Zero
    $bytes = $null
    try {
        $pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
        $plaintext = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer)
        if ($plaintext.Length -eq 0) { throw 'SECRET_EMPTY' }
        $bytes = [System.Text.Encoding]::UTF8.GetBytes($plaintext)
        $plaintext = $null
        $output = [Console]::OpenStandardOutput()
        $output.Write($bytes, 0, $bytes.Length)
        $output.Flush()
    } finally {
        if ($bytes) { [Array]::Clear($bytes, 0, $bytes.Length) }
        if ($pointer -ne [IntPtr]::Zero) { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer) }
        $secure.Dispose()
    }
} catch {
    # Never include an exception body, command arguments, or secret material.
    $allowed = @('SECRET_EXISTS', 'SECRET_EMPTY', 'SECRET_INVALID_LENGTH', 'SECRET_INTERNAL_ONLY', 'SECRET_NOT_CONFIGURED')
    $code = 'SECRET_OPERATION_FAILED'
    if ($allowed -contains $_.Exception.Message) { $code = $_.Exception.Message }
    else {
        $cause = $_.Exception
        while ($cause) {
            if ($cause -is [System.Security.Cryptography.CryptographicException]) { $code = 'SECRET_USER_SCOPE_UNAVAILABLE'; break }
            if ($cause -is [System.UnauthorizedAccessException]) { $code = 'SECRET_FILE_ACCESS_DENIED'; break }
            $cause = $cause.InnerException
        }
    }
    [Console]::Error.WriteLine($code)
    exit 1
}
