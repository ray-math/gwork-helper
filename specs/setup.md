# 처음 설치하기

강원 업무포털을 쓰는 교직원의 본인 Windows PC용입니다. Edge와 학교에서 사용하는 인증 프로그램, 유효한 서명용 인증서가 필요합니다. 업무포털에 직접 접속이 가능한 PC에서 시작하세요.

1. ZIP을 개인 로컬 폴더에 풀고 `gwork-helper` 폴더를 Codex 또는 Claude Code에서 열어 **설치해줘** 라고 요청하세요. 직접 시작하려면 `gwork-helper.cmd`를 두 번 클릭하세요.
2. 설치 프로그램이 Edge와 Node.js 22.13 이상을 확인합니다. Node.js가 없으면 winget의 사용자 설치를 시도합니다. Playwright는 잠금 파일에 따라 pnpm 또는 npm으로 준비합니다. 첫 설치는 인터넷 연결이 필요합니다. 학교 정책이나 패키지 관리자 문제로 설치가 중단되면 표시된 안내에 따라 설치한 뒤 다시 요청하세요.
3. C 드라이브의 GPKI → Certificate → Class2부터 서명용 인증서를 찾습니다. 한 개면 자동 선택합니다. 이름과 만료일을 확인하세요. 없으면 **찾아보기**에서 `_sig.cer`로 끝나는 파일 또는 `signCert.der`를 선택하세요. 암호화용 `_env.cer`와 개인키는 선택하지 마세요.
4. 암호는 이 PC의 설치 창에만 입력하세요. **동의하고 설치**를 누르면 전용 Edge 프로필을 준비하고 나이스 로그인과 화면 연결을 확인합니다. 기존 업무포털 로그인이 끊길 수 있습니다. 이미 동의한 경우 **설정 적용**으로 진행합니다.
5. 설치 폴더를 유지하세요. 바탕화면에 Gwork 바로가기 하나를 만들고 Codex용 스킬을 연결합니다. Claude Code는 폴더의 CLAUDE.md를 사용합니다. 두 번째부터 같은 cmd 파일로 나이스를 엽니다. 설정을 다시 열려면 설치를 다시 요청하세요.

Gwork 초기 설정과 업데이트에서 한컴 HWPX 변환기가 없으면 [한컴 공식 다운로드 안내](https://www.hancom.com/support/faqCenter/faq/detail/3131)에 있는 설치 파일을 내려받아 해시와 전자서명을 확인한 뒤 자동 설치합니다. Windows 권한 확인 창이 뜰 수 있습니다. 실패해도 나이스 설정은 계속됩니다. `./scripts/setup-hancom.ps1`로 재시도할 수 있습니다.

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

[한글 양식 작업](hanword.md)에는 Python 3.10 이상이 필요합니다. Python은 별도로 설치하세요. `./scripts/setup-runtime.ps1 -Check`에서 나이스 실행 환경은 ready, Python은 pythonReady, 한컴 변환기는 converterReady, 두 가지가 모두 필요한 HWP 열람 환경은 hwpReadReady로 확인합니다.

새 설치 시 전용 Edge가 시작되기 전에 등록·서명을 확인해 에듀파인 WXSClient만 자동 허용한다. 이전 설치에서 허용을 요청하면 `./scripts/setup-neis.ps1 -WxsProtocol Auto`로 다음 시작에 적용한다. 철회는 창을 닫은 상태에서 `-WxsProtocol Forget`. 기기 접근 권한과 별개다. WXS_VIEWER_NOT_READY이면 기존 창·등록·서명을 먼저 확인한다.

## GitHub 주소로 설치하기

사용자가 지정한 공개 GitHub 저장소의 소유자/저장소명을 사용한다. 저장소의 scripts/maintain.ps1을 확인하고 로컬 파일로 받아 Windows PowerShell에서 다음 명령을 실행한다. 주소는 해당 저장소의 실제 값으로 대체한다.

~~~powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File ./scripts/maintain.ps1 -Action Install -Repository owner/repo
~~~

최신 정식 Release의 gwork-helper.zip과 GitHub SHA-256을 대조한 뒤 사용자 로컬 Programs/GworkHelper에 설치한다. 이 폴더를 작업 루트로 열고 AGENTS.md를 따른다. 암호를 대신 입력하지 않는다. 설치 창의 연결 확인이 끝나야 성공이다.

ZIP을 이미 풀었다면 그 폴더에서 설치해줘라고 요청하거나 gwork-helper.cmd를 실행한다. [설치 안내](setup.md)와 [사용법](../USER_GUIDE.md)을 참고한다.

## 관리

전용 Edge를 닫고 기존 설치 폴더에서 다음과 같이 요청하세요.

> https://github.com/ray-math/gwork-helper 업데이트해줘

버전 확인은 창을 닫지 않아도 됩니다. `Check`는 GitHub 최신 버전만 확인하고 설치하지 않습니다.

- 업데이트 중 새 관리 도구가 개인 기능을 자동으로 정적 점검합니다. 검토가 필요한 항목은 [개인화](learning.md)에 따라 동작을 확인하고 복구합니다. 프로필·저장 자료와 개인용 도구는 배포에 포함하지 않습니다.
- 업데이트 시 기존 local/을 my/로 옮긴다. 두 폴더가 모두 있으면 덮어쓰지 않고 내용을 먼저 대조한다. 개인 문서와 코드에서 이전 경로를 직접 참조한 곳은 새 경로로 맞추고 같은 입력으로 확인한다.
- 한 설치에 개인 영역은 `my/` 하나입니다. 공통 선호는 `my/rules.md`에, 업무별 지침·도구·양식은 `my/` 아래 해당 업무에 모읍니다. 기존 개인 파일도 그대로 유지합니다. 이 폴더는 업데이트·초기화·프로그램 삭제 후에도 남습니다.
- AI는 기존 설치 위치와 버전을 확인합니다. v0.2.3 이하에서는 최신 공식 ZIP의 SHA-256을 GitHub 릴리즈와 대조하고 **기존 폴더와 분리해서** 풉니다. 새 폴더에서 `./scripts/maintain.ps1 Update -Target "기존 설치 폴더의 전체 경로"`를 실행합니다. 기존 폴더에 직접 압축을 풀면 수정 내용이 사라질 수 있습니다.
- AGENTS.md·CLAUDE.md에 연속된 줄로 추가한 지침은 해당 부분을 제외했을 때 이전 원본과 일치하고 추가 내용이 명확하면 개인 지침으로 옮깁니다. 배포 원본이 같은 기존 CJS·Python 업무 코드는 유지합니다. 관리 도구는 제외합니다. 그 외 수정과 이름 충돌은 `my/previous-버전-식별자/`에 원본을 보관하고 새 기본 파일을 적용합니다.
- AI는 ‘검토 필요’ 항목마다 이전 버전의 검증된 공식본과 백업, 새 공식본을 대조합니다. 백업은 실행하지 않습니다. 개인 변경만 `my/rules.md`와 `my/`의 별도 도구로 옮기고 기존 동작을 시험합니다. 이전 원본을 확인할 수 없거나 충돌이 남으면 보관 위치와 미적용 항목을 구분해 알립니다.

~~~powershell
./scripts/maintain.ps1 -Action Check
./scripts/maintain.ps1 -Action Update
./scripts/maintain.ps1 -Action Reset -Apply
./scripts/maintain.ps1 -Action Remove -Apply
~~~

초기화는 이 설치의 암호 파일·인증서 연결 설정·전용 Edge 프로필·학습 기록을 삭제한다. 삭제는 배포 파일과 설치한 종속성, 해당 설치의 바로가기와 스킬 연결도 제거한다. 원본 인증서, 개인 Edge, 작성한 초안·다운로드 문서 및 공용 프로그램은 유지된다. 삭제와 초기화는 사용자가 명시한 경우에만 실행한다. -Apply를 빼면 안내만 표시한다.
