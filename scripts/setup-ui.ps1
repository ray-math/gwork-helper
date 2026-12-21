Add-Type -AssemblyName PresentationFramework
Import-Module (Join-Path $PSHOME 'Modules\Microsoft.PowerShell.Security\Microsoft.PowerShell.Security.psd1') -ErrorAction Stop

function Show-GworkSetup([switch]$Preview) {
    [xml]$markup = @'
<Window xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation"
 Title="Gwork Helper v0.3.2 베타 설치" Width="550" SizeToContent="Height" ResizeMode="NoResize"
 WindowStartupLocation="CenterScreen" Background="#F5F8FC" Foreground="#15304B"
 FontFamily="Malgun Gothic" FontSize="14" UseLayoutRounding="True">
 <ScrollViewer VerticalScrollBarVisibility="Auto">
  <StackPanel Margin="28,22">
   <TextBlock Text="Gwork   ✦" FontSize="25" FontWeight="Bold" Foreground="#006D83"/>
   <TextBlock Text="업무포털에 쓰는 인증서를 확인하세요" FontSize="18" FontWeight="SemiBold" Margin="0,3,0,16"/>
   <TextBlock Name="Guide" Text="이름과 만료일을 확인하세요. 한 개만 있으면 자동 선택합니다." FontSize="13" Margin="0,0,0,6"/>
   <DockPanel Margin="0,0,0,6">
    <Button DockPanel.Dock="Right" Name="Refresh" Content="다시 찾기" Width="76" Margin="6,0,0,0"/>
    <Button Name="Browse" DockPanel.Dock="Right" Content="찾아보기" Width="76" Margin="6,0,0,0"/>
    <ComboBox Name="Cert" DisplayMemberPath="Label" Height="36" VerticalContentAlignment="Center"/>
   </DockPanel>
   <TextBlock Name="Source" FontSize="12" Foreground="#4B6471" TextWrapping="Wrap" Margin="0,0,0,14"/>
   <DockPanel>
    <TextBlock Text="인증서 암호" FontWeight="SemiBold" VerticalAlignment="Center"/>
   </DockPanel>
   <PasswordBox Name="Secret" Height="36" Padding="6" Margin="0,6,0,14" MaxLength="4096"/>
   <Border CornerRadius="10" Background="#E2F4F1" Padding="15">
    <StackPanel>
     <TextBlock FontWeight="Bold" Foreground="#075E65" Text="이 PC에서 Windows 계정으로 암호화합니다."/>
     <TextBlock TextWrapping="Wrap" FontSize="13" Margin="0,5,0,0" Text="암호는 이 창에만 입력하세요. Gwork는 암호를 AI 대화나 작업 결과로 전송하지 않습니다. 설정 점검과 로그인 때 이 PC에서 복호화합니다."/>
     <TextBlock TextWrapping="Wrap" FontSize="12" Margin="0,6,0,0" Foreground="#3C5B63" Text="같은 Windows 계정으로 실행한 다른 프로그램도 접근할 수 있으므로 본인 전용 PC에서 사용하세요."/>
    </StackPanel>
   </Border>
   <TextBlock Margin="0,14,0,4" TextWrapping="Wrap" FontWeight="SemiBold" Text="전용 Edge를 준비하고 나이스 로그인과 화면 연결을 확인합니다."/>
   <TextBlock TextWrapping="Wrap" FontSize="12" Text="기존 로그인이 끊길 수 있습니다. 전용 프로필은 사이트 설정과 방문 기록을 유지하며 시작할 때 쿠키를 지웁니다. 이름 저장, 바로가기 생성, Codex 스킬 연결을 진행합니다."/>
   <TextBlock TextWrapping="Wrap" FontSize="12" Margin="0,6,0,0" Text="인증 프로그램 연결을 위해 실행 중 https://gwe.eduptl.kr 의 로컬 네트워크 접근을 허용합니다. 특정 포트에 한정되지 않습니다."/>
   <TextBlock TextWrapping="Wrap" FontSize="12" Margin="0,6,0,0" Text="전용 Edge에서 https://klef.gwe.go.kr의 WXSClient 열기를 항상 허용합니다. 앱 등록과 서명을 확인한 뒤 적용하며 언제든 해제할 수 있습니다."/>
   <TextBlock Name="Problem" TextWrapping="Wrap" Foreground="#A12C20" MinHeight="24" Margin="0,5"/>
   <StackPanel Orientation="Horizontal" HorizontalAlignment="Right">
    <Button Content="취소" IsCancel="True" Padding="20,8" Margin="0,0,8,0"/>
    <Button Name="Install" Background="#006D83" Foreground="White" Padding="26,8" Content="동의하고 설치"/>
   </StackPanel>
  </StackPanel>
 </ScrollViewer>
</Window>
'@
    $win = [Windows.Markup.XamlReader]::Load([Xml.XmlNodeReader]::new($markup))
    $win.MaxHeight = [Windows.SystemParameters]::WorkArea.Height
    foreach ($key in 'Browse','Refresh','Cert','Secret','Source','Guide','Problem','Install') {
        Set-Variable -Name $key -Value $win.FindName($key)
    }
    $Secret.IsEnabled = !$hasSecret -or $ChangePassword
    if ($ChangePassword) { $win.Title += ' · 암호 변경' }
    if ($Preview) {
        $win.Title += ' · 미리보기'
        $Secret.IsEnabled = $false
        $Install.Content = '미리보기'
        $Install.IsEnabled = $false
    }
    if ($granted) { $Install.Content = '설정 적용' }
    $Cert.Add_SelectionChanged({
        $Secret.Clear(); $Problem.Text = ''
        if ($Cert.SelectedItem) { $Source.Text = '업무포털에 로그인할 때 사용하는 본인 인증서인지 확인하세요.' }
    })
    $scan = {
        $Cert.Items.Clear()
        foreach ($entry in @(Get-GworkCertificates)) { [void]$Cert.Items.Add($entry) }
        $Cert.IsEnabled = $Cert.Items.Count -gt 0
        $Guide.Text = '서명용 인증서 ' + $Cert.Items.Count + '개를 찾았습니다.'
        if ($Cert.Items.Count -eq 1) { $Cert.SelectedIndex = 0 }
        elseif (!$Cert.Items.Count) {
            $Guide.Text = '서명용 인증서를 찾지 못했습니다. 찾아보기를 눌러 주세요.'
            $Source.Text = 'GPKI → Certificate → Class2에서 이름이 _sig.cer로 끝나는 파일을 선택하세요. _env.cer와 .key 파일은 선택하지 마세요.'
        }
        else { $Source.Text = '목록에서 본인 이름과 만료일을 확인하고 선택하세요.' }
    }
    if ($hasOwner) {
        [void]$Cert.Items.Add([pscustomobject]@{Label="$owner   ·   등록된 사용자";Owner=$owner;File=$null})
        $Cert.SelectedIndex = 0
        $Guide.Text = '인증서를 갱신했다면 다시 찾기 또는 찾아보기로 재선택하세요.'
        $Cert.Add_SelectionChanged({
            if ($Cert.SelectedItem.File -and !$Preview) { $Secret.IsEnabled=$true }
        })
    } else { & $scan }
    if ($invalidSecret) { $Problem.Text = '이 계정에서 기존 암호를 읽을 수 없습니다. 암호를 다시 입력해 복구하세요.' }
    $Refresh.Add_Click($scan)
    $Browse.Add_Click({
        $dialog = [Microsoft.Win32.OpenFileDialog]::new()
        $dialog.Title = '서명용 인증서 선택 · _sig.cer 또는 signCert.der'
        $dialog.Filter = '서명용 인증서 (*_sig.cer, signCert.der)|*_sig.cer;*_sig.crt;*_sig.der;signCert.der;signCert.cer|공개 인증서|*.cer;*.der;*.crt'
        $defaultFolder = Get-GworkCertificateFolders | Where-Object { [IO.Directory]::Exists($_) } | Select-Object -First 1
        if ($defaultFolder) { $dialog.InitialDirectory = $defaultFolder }
        if ($dialog.ShowDialog($win)) {
            try {
                $candidate = Get-GworkCertificate $dialog.FileName
                $Cert.IsEnabled = $true
                $Cert.SelectedIndex = $Cert.Items.Add($candidate)
                $Guide.Text = '선택한 서명용 공개 인증서'
            }
            catch { $Problem.Text = '이름·유효기간과 서명 용도를 확인하세요. 개인키 파일은 선택하지 마세요.' }
        }
    })
    $Install.Add_Click({
        if ($Preview) { return }
        if (!$Cert.Items.Count) { & $scan }
        if (!$Cert.SelectedItem) { $Problem.Text = '본인 서명용 인증서를 선택하세요. 목록이 비어 있으면 찾아보기로 서명용 공개 인증서 파일을 선택하세요.'; return }
        if ($RenewCertificate -and !$Cert.SelectedItem.File) { $Problem.Text = '갱신한 인증서를 선택하세요.'; return }
        $cipher = $null
        if ($Secret.IsEnabled) {
            $secure = $Secret.SecurePassword
            try {
                if (!$secure.Length) { $Problem.Text = '인증서 암호를 입력하세요.'; return }
                if ($secure.Length -gt 50) { $Problem.Text = '인증서 암호는 50자까지 지원합니다.'; return }
                $cipher = [Text.Encoding]::UTF8.GetBytes((ConvertFrom-SecureString -SecureString $secure))
            } catch { $Problem.Text = 'Windows 계정의 암호화 기능을 확인하세요.'; return }
            finally { $secure.Dispose(); $Secret.Clear() }
        }
        $win.Tag = @{Owner=$Cert.SelectedItem.Owner; Id=$Cert.SelectedItem.Id; File=$Cert.SelectedItem.File; Cipher=$cipher; Login=$true; Choice='Y'}
        $win.DialogResult = $true
    })
    try { if ($win.ShowDialog()) { return $win.Tag } }
    finally { $Secret.Clear() }
}

function Complete-GworkSetup {
    $code = 0
    $message = '설치가 끝났습니다. 설치 폴더에서 학교 업무를 요청하세요.'
    if ($selection.Login) {
        $proc = [Diagnostics.Process]::new()
        $timer = [Windows.Threading.DispatcherTimer]::new()
        try {
            $info = $proc.StartInfo
            $info.FileName = $node
            $info.WorkingDirectory = $PSScriptRoot
            $info.Arguments = 'setup-check.cjs'
            $info.EnvironmentVariables['NEIS_POWERSHELL_EXE'] = (Get-Process -Id $PID).Path
            $info.UseShellExecute = $false
            $info.CreateNoWindow = $true
            $info.RedirectStandardOutput = $true
            [void]$proc.Start()
            $read = $proc.StandardOutput.ReadToEndAsync()
            $progress = [Windows.Window]::new()
            $progress.Title = 'Gwork  ·  로그인과 나이스 화면을 확인하고 있습니다'
            $progress.Width = 420
            $progress.Height = 85
            $progress.WindowStartupLocation = 'CenterScreen'
            $progress.ResizeMode = 'NoResize'
            $progress.Content = [Windows.Controls.ProgressBar]::new()
            $progress.Content.Margin = '16'
            $progress.Content.IsIndeterminate = $true
            $timer.Interval = [TimeSpan]::FromMilliseconds(200)
            $timer.Add_Tick({ if ($proc.HasExited -and $read.IsCompleted) { $progress.DialogResult = $true } })
            $timer.Start()
            if (!$progress.ShowDialog()) { throw 'WAIT_CANCELLED' }
            $reply = $read.Result | ConvertFrom-Json
            if (!$reply.ok -or !$reply.connected) { throw 'LOGIN_FAILED' }
            $message = if ($reply.reused) { '설치가 끝났습니다. 기존 연결을 재사용해 저장된 암호는 다음 로그인 때 확인합니다.' }
                       else { '설치와 나이스 로그인 확인이 끝났습니다.' }
        } catch {
            $code = 3
            $message = '설정은 저장됐지만 로그인을 확인하지 못했습니다. 인증 프로그램과 인증서 유효기간을 확인하세요. 암호가 바뀌었다면 암호 변경을 요청하세요.'
            switch -Regex ($reply.code) {
                '^(EDGE_MEMORY_UNAVAILABLE|HOST_MEMORY_UNAVAILABLE|HOST_RESOURCES_UNAVAILABLE)$' { $message = 'Windows에서 실행 자원을 확보하지 못했습니다. 사용하지 않는 앱을 닫고 Gwork를 실행하세요. 다시 설치할 필요는 없습니다.' }
                '^CERT_(LIST_EMPTY|SELECTION_REQUIRED)$' { $message = '업무포털에서 일치하는 인증서 한 개를 찾지 못했습니다. 인증 프로그램과 서명 인증서 저장 위치, 같은 이름의 중복 인증서를 확인하세요.' }
                '^CERT_CLIENT_NOT_READY$' { $message = '인증창이나 인증서 목록이 준비되지 않았습니다. 업무포털 인증 프로그램 실행 상태와 브라우저 권한 안내를 확인하세요.' }
                '^CERT_PASSWORD_INPUT_BLOCKED$' { $message = '인증서 암호 입력란을 사용할 수 없습니다. 인증창의 키보드 보안 안내를 확인하세요.' }
                '^(CERT|PORTAL)_.+_NOT_UNIQUE$' { $message = '인증창이나 버튼이 여러 개라 자동 조작을 중단했습니다. 전용 창에서 중복 창과 안내를 확인하세요.' }
                '^PORTAL_LOGIN_(BLOCKED|MISSING)$' { $message = '로그인 버튼을 사용할 수 없습니다. 포털 공지와 브라우저 권한 요청을 확인하세요.' }
                '^PORTAL_LOADING_TIMEOUT$' { $message = '포털 로딩이 길어지고 있습니다. 네트워크 연결과 포털 점검 여부를 확인하세요.' }
                '^NEIS_SESSION_EXPIRED$' { $message = '나이스 연결이 만료되었습니다. 미저장 작업을 확인한 뒤 전용 실행기로 다시 연결하세요.' }
                '^NEIS_EXTENSION_REQUIRED$' { $message = '나이스에 로그인 연장 안내가 떠 있습니다. 전용 창에서 연장 여부를 확인하세요.' }
                '^MANUAL_CONTROL$' { $message = '직접 조작 중인 전용 창을 유지했습니다. 작업을 마친 뒤 연결을 확인하세요.' }
                '^AUTH_NOT_CONFIRMED$' { $message = '인증을 시도했지만 완료를 확인하지 못했습니다. 암호를 다시 보내지 않았습니다. 인증 프로그램과 암호를 확인하세요.' }
                '^PORTAL_ONLY$' { $message = '업무포털이 이미 열려 있습니다. 업무포털에서 나이스를 열어 연결을 확인하세요.' }
                '^SESSION_NOT_READY$' { $message = '로그인 후 나이스 화면이 아직 준비되지 않았습니다. 열려 있는 전용 창을 확인하세요.' }
            }
            if ($reply.code -match '^[A-Z_]{2,64}$') { $message += " ($($reply.code))" }
            if ($_.Exception.Message -eq 'WAIT_CANCELLED') { $message = '설정은 저장했습니다. 확인 창을 닫아도 로그인은 계속될 수 있습니다.' }
        } finally { $timer.Stop(); $proc.Dispose() }
    }
    if ($notes) { $message += [Environment]::NewLine + (($notes | Select-Object -Unique) -join [Environment]::NewLine) }
    [void][Windows.MessageBox]::Show($message,'Gwork')
    return $code
}
