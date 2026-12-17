[CmdletBinding()]
param()
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$source = Join-Path $root 'skills/neis-service-navigation/SKILL.md'
$homeDir = if ($env:CODEX_HOME) { $env:CODEX_HOME } else { Join-Path $env:USERPROFILE '.codex' }
$dir = Join-Path $homeDir 'skills/gwork-helper'
$target = Join-Path $dir 'SKILL.md'
if ([IO.Path]::GetFullPath($target) -eq [IO.Path]::GetFullPath($source)) { return }
$src = [IO.File]::ReadAllText($source)
$front = [regex]::Match($src, '(?s)\A---\r?\n.*?\r?\n---\r?\n')
if (!$front.Success) { throw 'Missing skill metadata' }
$marker = '<!-- managed by gwork-helper/install-neis-skill.ps1 -->'
$body = @"
$($front.Value)
$marker
# 학교 업무

다른 프로젝트에서도 나이스, 업무포털, K-에듀파인 공문과 이음톡(GWE Talk) 발신자 검색·쪽지 원문 열기·첨부 다운로드 및 관련 학교 업무의 일정·제출 조건·후속 조치 확인에는 다음 스킬 원본을 읽고 적용한다.

$source

실행 루트는 $root 이다. 이음톡은 Gwork 전용 도구로 내 PC 쪽지를 먼저 검색하고 필요한 첨부만 저장한다. 나이스 작업은 프로젝트 전용 명령으로 한 번 로그인하고 사용자와 같은 나이스 창에서 작업한다. 직접 조작 중에는 양보하고, 명확하게 다시 맡기면 현재 화면부터 이어간다. Computer Use, CUA, 개인 브라우저 조작은 사용하지 않는다. 암호는 채팅이나 명령줄에 받지 않는다. 시스템 변경은 사용자가 명시적으로 요청할 때만 한다.
"@
if (Test-Path -LiteralPath $target) {
    $old = [IO.File]::ReadAllText($target)
    if ($old -ceq $body) { return }
    if (!$old.Contains($marker)) { Write-Warning '기존 사용자 스킬을 유지했습니다. 프로젝트 스킬을 직접 사용하세요.'; return }
}
$null = [IO.Directory]::CreateDirectory($dir)
[IO.File]::WriteAllText($target, $body, [Text.UTF8Encoding]::new($false))
Write-Host "나이스 스킬 연결 완료 $target"
