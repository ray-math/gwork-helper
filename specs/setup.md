# 처음 설치하기

강원 업무포털을 쓰는 교직원의 본인 Windows PC용입니다. Edge와 학교에서 사용하는 인증 프로그램, 유효한 서명용 인증서가 필요합니다. 업무포털에 직접 접속이 가능한 PC에서 시작하세요.

1. ZIP을 개인 로컬 폴더에 풀고 `gwork-helper` 폴더를 Codex 또는 Claude Code에서 열어 **설치해줘** 라고 요청하세요. 직접 시작하려면 `gwork-helper.cmd`를 두 번 클릭하세요.
2. 설치 프로그램이 Edge와 Node.js 22.13 이상을 확인합니다. Node.js가 없으면 winget의 사용자 설치를 시도합니다. Playwright는 잠금 파일에 따라 pnpm 또는 npm으로 준비합니다. 첫 설치는 인터넷 연결이 필요합니다. 학교 정책이나 패키지 관리자 문제로 설치가 중단되면 표시된 안내에 따라 설치한 뒤 다시 요청하세요.
3. C 드라이브의 GPKI → Certificate → Class2부터 서명용 인증서를 찾습니다. 한 개면 자동 선택합니다. 이름과 만료일을 확인하세요. 없으면 **찾아보기**에서 `_sig.cer`로 끝나는 파일 또는 `signCert.der`를 선택하세요. 암호화용 `_env.cer`와 개인키는 선택하지 마세요.
4. 암호는 이 PC의 설치 창에만 입력하세요. **동의하고 설치**를 누르면 전용 Edge 프로필을 준비하고 나이스 로그인과 화면 연결을 확인합니다. 기존 업무포털 로그인이 끊길 수 있습니다. 이미 동의한 경우 **설정 적용**으로 진행합니다.
5. 설치 폴더를 유지하세요. 바탕화면에 Gwork 바로가기 하나를 만들고 Codex용 스킬을 연결합니다. Claude Code는 폴더의 CLAUDE.md를 사용합니다. 두 번째부터 같은 cmd 파일로 나이스를 엽니다. 설정을 다시 열려면 설치를 다시 요청하세요.

한글 문서 작업에는 Python이 필요합니다. 공문 본문은 WXSClient, PDF 발췌는 PyMuPDF 또는 pypdf, 쪽지는 본인의 GWE Talk 로컬 기록을 사용합니다. 이 선택 프로그램과 인증 프로그램은 자동 설치하지 않습니다.

## 설치 점검과 암호 보호

Gwork는 설치한 폴더의 private에 이름과 설정을 저장합니다. 암호 파일에는 현재 Windows 계정의 DPAPI로 암호화한 값을 기록하고 현재 사용자만 접근하게 권한을 설정합니다. Gwork는 암호를 AI 대화, 명령 인수 또는 진단 결과로 전달하지 않습니다. 설정 확인과 로그인 과정에서 암호를 로컬에서 복호화합니다. 같은 Windows 계정의 다른 프로그램도 복호화할 수 있으므로 신뢰하는 PC에서만 사용하세요. 설치한 폴더를 다른 사람과 공유하지 마세요.

설치 때 실행 환경과 Playwright를 검사하고 필요한 경우 복구 후 다시 확인합니다. 기본 로그인 시험에서는 나이스 메인 화면과 로그인 상태만 확인합니다. 이미 로그인한 경우에는 새 암호 검증을 다음 로그인으로 미룹니다. 창에 표시된 오류 코드만 공유하고 암호나 개인키는 보내지 마세요.

## AI 설치 실행 절차

설치 명령이 공개 인증서를 자동으로 찾아 로컬 창에 표시한다. 별도 파일 목록이나 이름을 채팅으로 가져오지 않는다. 비어 있으면 다시 찾기와 서명용 인증서 선택 방법을 안내한다.

“설치해줘” 등 초기 설정 요청은 Windows 설치 루트에서 아래 명령을 호스트 권한으로 한 번 실행하고 완료까지 기다린다. 먼저 사용자에게 설치 창에서 인증서·암호와 동의를 직접 입력한다고 안내한다. 비밀번호·개인키를 요청하거나 읽지 않는다.

```powershell
powershell.exe -NoLogo -NoProfile -STA -WindowStyle Hidden -ExecutionPolicy Bypass -File ".\scripts\install-gwork.ps1"
```

종료 코드 2는 사용자 취소, 3은 설정 저장 후 로그인 확인 실패다. 오류 시 자동으로 인증을 반복하지 않는다. 성공 시 같은 폴더에서 `powershell.exe -NoProfile -ExecutionPolicy Bypass -File ".\scripts\setup-neis.ps1" -Check`와 `powershell.exe -NoProfile -ExecutionPolicy Bypass -File ".\scripts\headless-neis.ps1" status`로 설정 완료와 현재 연결 상태를 구분해 안내한다.

## 설정 확인과 변경

설치 폴더에서 PowerShell로 다음을 실행하면 접속 없이 로컬 설정 파일과 Playwright 유무를 확인합니다.

```powershell
./scripts/setup-neis.ps1 -Check
```

재설치 시 기존 인증 정보를 유지하고 연결을 확인한다. 암호 변경을 명시한 경우에만 `./scripts/setup-neis.ps1 -ChangePassword`, 인증서 갱신은 `./scripts/setup-neis.ps1 -RenewCertificate`를 실행한다. PC 또는 Windows 계정이 바뀌면 새로 등록하세요. 기존 동의 정보와 프로필이 다른 사람의 것이면 사용을 중단하고 본인용 새 설치 폴더를 사용하세요.

메신저는 기본 설치 위치를 사용합니다. 별도 위치는 환경 변수 `GWE_TALK_HOME`에 로컬 설치 폴더를 지정할 수 있습니다. 계정이 여러 개이거나 로컬 저장 구조가 다르면 이 기능만 건너뛸 수 있습니다. 쪽지 데이터베이스는 옮기지 마세요.

전용 프로필은 개인 Edge와 분리되며, 방문 기록과 캐시가 남을 수 있습니다. 새 실행 때 로그인 쿠키를 지웁니다. 설치 동의 후 https://klef.gwe.go.kr 의 WXSClient 열기 권한을 전용 프로필에서 자동 설정합니다. 기존 임시 모드에서 전용으로 전환할 때만 `./scripts/setup-neis.ps1 -RememberEdge`를 실행하세요.

[한글 양식 작업](hanword.md)에는 Python 3.10 이상이 필요합니다. HWP를 HWPX로 변환할 때만 한컴 HWPX 변환기도 필요합니다. 설치 여부는 `./scripts/convert-hanword.ps1 -Check`로 확인하세요.

새 설치 시 전용 Edge가 시작되기 전에 등록·서명을 확인해 에듀파인 WXSClient만 자동 허용한다. 이전 설치에서 허용을 요청하면 `./scripts/setup-neis.ps1 -WxsProtocol Auto`로 다음 시작에 적용한다. 철회는 창을 닫은 상태에서 `-WxsProtocol Forget`. 기기 접근 권한과 별개다. WXS_VIEWER_NOT_READY이면 기존 창·등록·서명을 먼저 확인한다.
