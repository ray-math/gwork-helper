# Gwork Helper

Windows의 Codex 또는 Claude Code에 **이 GitHub 저장소 주소와 “설치해줘”** 를 함께 입력하세요. 인증서 암호는 본인 PC의 설치 창에만 입력하세요.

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
