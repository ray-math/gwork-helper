# Gwork Helper

## 설치 방법

업무포털에 접속할 수 있는 Windows PC에서 **Codex 또는 Claude Code**를 열고 아래 한 줄을 그대로 보내세요.

> [https://github.com/ray-math/gwork-helper](https://github.com/ray-math/gwork-helper) 설치해줘

1. 설치 창이 열리면 본인의 **서명용 인증서**와 만료일을 확인하세요.
2. 인증서 암호는 채팅에 쓰지 말고 **PC에 뜬 설치 창**에 입력하세요. 암호는 현재 Windows 계정으로 암호화해 이 PC에 저장합니다.
3. 나이스 로그인과 화면 연결이 확인되면 설치 폴더에서 원하는 업무를 말하세요.

직접 설치하려면 [최신 ZIP 내려받기](https://github.com/ray-math/gwork-helper/releases/latest/download/gwork-helper.zip) → 압축 풀기 → `gwork-helper.cmd` 실행 순서로 진행하세요. [처음 설치할 때 자주 묻는 내용](specs/setup.md)

## 어떤 일을 맡길 수 있나요?

**나이스와 공문 화면을 함께 보며 작업하세요.** 전용 Edge에서 AI가 처리하는 과정을 볼 수 있습니다. 선생님이 작업 화면을 클릭하면 해당 탭의 AI 작업이 멈춥니다. 직접 확인하거나 수정한 뒤 **AI에게 맡기기**를 누르면 현재 화면에서 이어갈 수 있습니다. 별도 기안기 창에는 이 기능이 적용되지 않습니다.

- **나이스 복무 신청**: 일정이 겹치는지 확인하고 신청서 입력부터 저장, 저장 결과 재조회까지 진행합니다.
- **결재 현황과 보고서**: 내가 상신한 문서 중 완결된 건과 진행 중인 건을 구분하고, 보고서 내용을 확인하거나 파일로 저장합니다.
- **업무포털·K-에듀파인**: 공람·접수 문서부터 과거 공문까지 찾아 본문과 붙임을 함께 저장하고, 정정 사항과 제출 기한을 확인합니다.
- **공문 작성**: 이전 공문과 올해 근거 문서를 대조해 ODT 초안을 만듭니다. 지원하는 서식은 기안기에 불러와 임시저장한 뒤 다시 열어 확인합니다.
- **출장과 여비 정산**: 출장 공문에서 일정과 장소를 찾아 신청서를 작성하고, 승인 후에는 출장명령서와 증빙을 바탕으로 학교 양식에 맞춰 정산 초안을 만듭니다.
- **GWE Talk 조회**: PC에 저장된 받은 쪽지와 보낸 쪽지를 검색하고 이미 내려받은 첨부파일을 확인합니다.
- **한글 문서 편집**: HWP를 HWPX로 변환하고 본문과 표를 찾아 여러 항목을 한 번에 수정한 뒤 새 파일로 저장합니다.

승인요청·상신·결재·발송은 선생님이 직접 합니다. 학교별 업무 권한과 설치 프로그램에 따라 이용 범위가 달라집니다. [자세한 사용법과 요청 예시](USER_GUIDE.md)

<details>
<summary>설치 에이전트용 절차와 업데이트·초기화·삭제 명령</summary>

## 설치를 진행하는 에이전트

사용자가 지정한 공개 GitHub 저장소의 소유자/저장소명을 사용한다. 저장소의 scripts/maintain.ps1을 확인하고 로컬 파일로 받아 Windows PowerShell에서 다음 명령을 실행한다. 주소는 해당 저장소의 실제 값으로 대체한다.

~~~powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File ./scripts/maintain.ps1 -Action Install -Repository owner/repo
~~~

최신 정식 Release의 gwork-helper.zip과 GitHub SHA-256을 대조한 뒤 사용자 로컬 Programs/GworkHelper에 설치한다. 이 폴더를 작업 루트로 열고 AGENTS.md를 따른다. 암호를 대신 입력하지 않는다. 설치 창의 연결 확인이 끝나야 성공이다.

ZIP을 이미 풀었다면 그 폴더에서 설치해줘라고 요청하거나 gwork-helper.cmd를 실행한다. [설치 안내](specs/setup.md)와 [사용법](USER_GUIDE.md)을 참고한다.

## 관리

전용 Edge를 닫고 설치 폴더에서 요청한다. 업데이트는 GitHub 설치 시 기억한 배포처를 사용한다. ZIP 설치 시 최초 한 번 -Repository owner/repo를 추가한다. 수정된 배포 파일이 있으면 덮어쓰지 않는다.

~~~powershell
./scripts/maintain.ps1 -Action Update
./scripts/maintain.ps1 -Action Reset -Apply
./scripts/maintain.ps1 -Action Remove -Apply
~~~

초기화는 이 설치의 암호 파일·인증서 연결 설정·전용 Edge 프로필·학습 기록을 삭제한다. 삭제는 배포 파일과 설치한 종속성, 해당 설치의 바로가기와 스킬 연결도 제거한다. 원본 인증서, 개인 Edge, 작성한 초안·다운로드 문서 및 공용 프로그램은 유지된다. 삭제와 초기화는 사용자가 명시한 경우에만 실행한다. -Apply를 빼면 안내만 표시한다.

</details>
