[CmdletBinding()]
param([switch]$PrepareOnly)
$ErrorActionPreference = 'Stop'
$env:NODE_USE_SYSTEM_CA='1'
$env:NEIS_POWERSHELL_EXE = (Get-Process -Id $PID).Path
$root = Split-Path $PSScriptRoot -Parent
$runtime = Join-Path $PSScriptRoot 'setup-runtime.ps1'
function Invoke-SetupWorker([string]$scriptFile) {
    # Do not block the UI thread while the package manager is running.
    $worker = [PowerShell]::Create()
    try {
        $null=$worker.AddScript('param($file,$dir) $ErrorActionPreference="Stop"; Set-Location -LiteralPath $dir; & $file').AddArgument($scriptFile).AddArgument($root)
        $job=$worker.BeginInvoke()
        while (!$job.IsCompleted) {
            if ($showProgress) {
                $window.Dispatcher.Invoke([Action]{},[Windows.Threading.DispatcherPriority]::Background)
                if (!$window.IsVisible) { $worker.Stop(); exit 2 }
            }
            Start-Sleep -Milliseconds 100
        }
        $null=$worker.EndInvoke($job)
        # setup-runtime throws on failure. A recovered native probe may have written stderr.
    } finally {
        $worker.Dispose()
    }
}
Set-Location -LiteralPath $root
try {
    $edge = @(${env:ProgramFiles(x86)}, $env:ProgramFiles, $env:LOCALAPPDATA) |
        Where-Object { $_ -and [IO.File]::Exists((Join-Path $_ 'Microsoft\Edge\Application\msedge.exe')) }
    if (!$edge) { throw 'Microsoft Edge를 찾지 못했습니다. Windows에 Edge를 설치한 뒤 다시 실행하세요.' }
    $showProgress = !$PrepareOnly -and !(Test-Path -LiteralPath (Join-Path $root 'private\profile.json'))
    if ($showProgress) {
        Add-Type -AssemblyName PresentationFramework
        $window = [Windows.Markup.XamlReader]::Parse(@'
<Window xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation" Title="Gwork 설치" Width="462" Height="195" WindowStartupLocation="CenterScreen" ResizeMode="NoResize" Background="#F5FAFC" FontFamily="Malgun Gothic">
 <StackPanel Margin="26,20">
  <TextBlock Foreground="#086D76" FontSize="15" FontWeight="Bold">Gwork   ✦</TextBlock>
  <TextBlock Margin="0,9,0,6" FontSize="17" FontWeight="SemiBold">필요한 프로그램을 준비하고 있습니다</TextBlock>
  <TextBlock Name="Detail" Foreground="#42566B">실행 환경을 점검하고 누락되거나 손상된 구성 요소를 복구합니다.</TextBlock>
  <ProgressBar Margin="0,17,0,0" IsIndeterminate="True" Foreground="#068482" Height="4"/>
 </StackPanel>
</Window>
'@)
        $window.Show()
    }
    try { Invoke-SetupWorker $runtime } catch { if ($showProgress) { $window.Close() }; throw }
    if ($PrepareOnly) {
        $check = & $runtime -Check | ConvertFrom-Json
        if (!$check.converterReady) {
            $reason = ''
            try {
                Invoke-SetupWorker (Join-Path $PSScriptRoot 'setup-hancom.ps1')
            } catch {
                $reason = $_.Exception.GetBaseException().Message
            }
            $check = & $runtime -Check | ConvertFrom-Json
            if (!$check.converterReady) {
                Write-Warning "한컴 HWPX 변환기를 확인하지 못했습니다. ./scripts/setup-hancom.ps1로 다시 시도하세요. $reason"
            }
        }
        if (!$check.pythonReady) { Write-Warning '한글 문서 작업에는 Python 3.10 이상이 필요합니다. 설치 후 ./scripts/setup-runtime.ps1 -Check로 확인하세요.' }
        $check | ConvertTo-Json -Compress
        if (Test-Path -LiteralPath (Join-Path $root 'private\profile.json')) {
            try { $null = & (Join-Path $PSScriptRoot 'gwork-shell.ps1') -Shortcut -MigrateOnly }
            catch { Write-Warning '기존 바탕화면 바로가기는 그대로 뒀습니다.' }
        }
        return
    }
    $mutex=[Threading.Mutex]::new($false,'Local\GworkEnrollmentWizard')
    $locked=$false
    try {
        try { $locked=$mutex.WaitOne(0) } catch [Threading.AbandonedMutexException] { $locked=$true }
        if (!$locked) { Write-Output 'SETUP_IN_PROGRESS'; exit 4 }
        try {
            if ($showProgress) { $window.FindName('Detail').Text='한컴 HWPX 변환기를 확인하고 없으면 설치합니다.' }
            Invoke-SetupWorker (Join-Path $PSScriptRoot 'setup-hancom.ps1')
        }
        catch {
            Add-Type -AssemblyName PresentationFramework
            $reason=$_.Exception.GetBaseException().Message
            [void][Windows.MessageBox]::Show("한컴 HWPX 변환기를 준비하지 못했습니다. 나이스 설정은 계속합니다. HWP 변환이 필요하면 설치를 다시 실행하세요.`n$reason",'Gwork 설치 확인','OK','Warning')
        }
        finally { if ($showProgress) { $window.Close() } }
        $check = & $runtime -Check | ConvertFrom-Json
        if (!$check.pythonReady) {
            Add-Type -AssemblyName PresentationFramework
            [void][Windows.MessageBox]::Show('한글 문서 작업에는 Python 3.10 이상이 필요합니다. 나이스 설정은 계속합니다.','Gwork 설치 확인','OK','Warning')
        }
        & (Join-Path $PSScriptRoot 'setup-neis.ps1') -Wizard
    } finally {
        if ($locked) { $mutex.ReleaseMutex() }
        $mutex.Dispose()
    }
    exit $LASTEXITCODE
} catch {
    if ($PrepareOnly) { throw }
    $message=$_.Exception.GetBaseException().Message
    Add-Type -AssemblyName PresentationFramework
    [void][Windows.MessageBox]::Show($message,'Gwork 설치 확인','OK','Warning')
    exit 1
}
