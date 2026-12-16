param([switch]$Portal)
$ErrorActionPreference = 'Stop'

# The existing shortcut runs this launcher in a hidden STA PowerShell.
function Show-NeisProgress {
    Add-Type -AssemblyName PresentationFramework
    $window = [Windows.Markup.XamlReader]::Parse(@"
<Window xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation"
    Width="240" Height="56" WindowStyle="None" AllowsTransparency="True"
    ShowActivated="False" ShowInTaskbar="False" Topmost="True" Focusable="False"
    Background="Transparent" ResizeMode="NoResize" IsHitTestVisible="False">
  <Border Background="#F0153340" BorderBrush="#637EF5E0" BorderThickness="1" CornerRadius="20" Padding="20,9">
    <StackPanel VerticalAlignment="Center">
      <TextBlock Foreground="White" FontFamily="Malgun Gothic" FontWeight="SemiBold" FontSize="13">$(if($Portal){'Gwork 업무포털을 여는 중입니다'}else{'나이스 창을 준비하고 있습니다'})</TextBlock>
      <ProgressBar Foreground="#82FAE4" Background="#395560" BorderThickness="0" Margin="0,7,0,0" Height="3" IsIndeterminate="True"/>
    </StackPanel>
  </Border>
</Window>
"@)
    $area = [Windows.SystemParameters]::WorkArea
    $window.Left = $area.Right - $window.Width - 18
    $window.Top = $area.Bottom - $window.Height - 18
    $window.Show()
    return $window
}

function Show-NeisFailure([string]$Code) {
    if ($Code -cnotmatch '^[A-Z0-9_]{1,70}$') { $Code = 'SESSION_UNAVAILABLE' }
    $message = switch -Regex ($Code) {
        '^(HOST_MEMORY_UNAVAILABLE|EDGE_MEMORY_UNAVAILABLE|HOST_RESOURCES_UNAVAILABLE)$' { 'Windows에서 실행 자원을 확보하지 못했습니다. 사용하지 않는 앱을 닫은 뒤 다시 열어 주세요.'; break }
        '^CERT_LIST_EMPTY$' { '업무포털의 인증서 목록이 비어 있습니다. 인증 프로그램과 인증서 저장 장치를 확인하세요.'; break }
        '^CERT_SELECTION_REQUIRED$' { '본인과 일치하는 인증서가 없거나 여러 개입니다. 인증서 이름과 유효기간을 확인하세요.'; break }
        '^AUTH_NOT_CONFIRMED$' { '인증 후 로그인을 확인하지 못했습니다. 자동으로 암호를 다시 보내지 않았습니다.'; break }
        '^PORTAL_HOME_UNAVAILABLE$' { '로그인된 업무포털 첫 화면을 확인하지 못했습니다. 전용 창의 로그인 상태를 확인해 주세요.'; break }
        '^(SETUP_REQUIRED|LOGIN_PROFILE|NODE_)' { '나이스 초기 설정을 확인해 주세요.'; break }
        '^(CERT_|LOGIN_SECRET)' { '서명용 인증서와 등록한 암호를 확인해 주세요.'; break }
        '^(SESSION_CANCELLATION|PREVIOUS_RUN|LOCK_|SESSION_CONNECTION)' { '기존 나이스 연결을 확인할 수 없어 새로 로그인하지 않았습니다.'; break }
        default { '나이스 창을 열 수 없습니다. 도우미에 아래 오류 코드를 알려 주세요.' }
    }
    $shell = New-Object -ComObject WScript.Shell
    $caption=if($Portal){'Gwork 바로열기'}else{'gwork-helper'}
    [void]$shell.Popup(($message + [Environment]::NewLine + $Code), 0, $caption, 48)
}

# Coalesce repeated desktop clicks only until the first window is ready.
$gate = [Threading.Mutex]::new($false, 'Local\GworkHelperDesktopLaunch')
$owned = $false
$window = $null
$process = $null
$code = 'NODE_UNAVAILABLE'
try {
    try { $owned = $gate.WaitOne(0) } catch [Threading.AbandonedMutexException] { $owned = $true }
    if (!$owned) { return }
    . (Join-Path $PSScriptRoot 'node-runtime.ps1')
    $process = [Diagnostics.Process]::new()
    $process.StartInfo.FileName = Resolve-NeisNode
    $process.StartInfo.WorkingDirectory = $PSScriptRoot
    $process.StartInfo.Arguments = if($Portal){'headless-neis.cjs show-portal'}else{'headless-neis.cjs show-main'}
    $process.StartInfo.UseShellExecute = $false
    $process.StartInfo.CreateNoWindow = $true
    $process.StartInfo.RedirectStandardOutput = $true
    $process.StartInfo.EnvironmentVariables['NEIS_POWERSHELL_EXE'] = (Get-Process -Id $PID).Path
    [void]$process.Start()
    $code = 'SESSION_UNAVAILABLE'
    $line = $process.StandardOutput.ReadLineAsync()
    if (!$line.Wait(600)) {
        try { $window = Show-NeisProgress } catch { $window = $null }
        while (!$line.Wait(50)) {
            if ($window) { [void]$window.Dispatcher.Invoke([Action]{}, [Windows.Threading.DispatcherPriority]::Background) }
        }
    }
    if ($window) { $window.Close(); $window = $null }
    $reply = $line.Result | ConvertFrom-Json
    if ($reply.ok -ne $true) {
        # An existing owner is already preparing and will show the window.
        if ($reply.code -in 'SESSION_STARTING','QUEUE_WAIT_TIMEOUT') { return }
        $code = $reply.code
        throw 'Launch failed'
    }
    $gate.ReleaseMutex()
    $owned = $false
    # The CLI has handed the browser to its independent owner.
} catch {
    if ($window) { $window.Close(); $window = $null }
    Show-NeisFailure $code
    exit 1
} finally {
    if ($process) { $process.Dispose() }
    if ($owned) { $gate.ReleaseMutex() }
    $gate.Dispose()
}
