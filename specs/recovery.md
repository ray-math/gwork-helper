# 문제가 생겼을 때

먼저 명령이 전달됐는지와 실제 업무 상태를 구분한다. 가능한 조회와 자료 준비를 이어가고, 사람이 결정해야 하는 항목만 묻는다. 일반 업무 중 코드를 변경하지 않는다.

| 상황 | 다음 단계 |
|---|---|
| PORTAL_LOGIN_BLOCKED | 먼저 `status`로 전용 세션이 연결됐는지 확인합니다. 0.3.3부터 최초 로그인과 나이스 진입이 끝날 때까지 전용 Edge 창을 복원 상태로 유지합니다. 이전 버전에서 같은 오류가 반복되면 업데이트하세요. 업데이트 후에도 막히면 포털 공지나 인증 프로그램 안내가 떠 있는지 확인하세요. 로그인 버튼을 반복해서 누르지 않습니다. |
| CERT_CLIENT_NOT_READY · PORTAL_LOADING_TIMEOUT | 알려진 공지와 지연된 인증창은 실행기가 먼저 확인합니다. 오류가 남으면 hint에 따라 인증 프로그램, 네트워크, 권한 요청을 구분합니다. |
| CERT_PASSWORD_INPUT_BLOCKED · AUTH_NOT_CONFIRMED | 암호를 다시 입력하지 않는다. 전용 창의 보안 안내와 실제 연결 상태를 먼저 확인한다. |
| 예전 HWP 서류를 읽지 못함 | [한글 읽기](hanword.md)에서 호스트 inspect로 확인한다. 변환기 누락과 문서 자체의 변환 실패를 구분하고 읽을 수 있는 자료부터 활용한다. |
| SETUP_IN_PROGRESS | 이미 열린 설치 창을 기다린다. 완료 후 연결된 세션에서 원래 조회만 계속한다. |
| SETUP_CANCELLED · SETUP_LOGIN_UNCONFIRMED | 자동으로 재로그인하지 않는다. 취소는 중단하고, 로그인 미확인은 status로 확인한다. |
| CERT_SELECTION_REQUIRED | 공개 인증서의 표시명·만료일과 포털의 일치 여부를 확인한다. 임의의 항목으로 시도하지 않는다. |
| 설치 확인이 필요함 | [설치 안내](setup.md)의 -Check 결과와 누락된 구성만 확인한다. 암호는 PC에서만 입력한다. |
| NO_SHARED_SESSION | 실제 업무가 있을 때 `./scripts/headless-neis.ps1 connect`로 한 번 연결한다. 로그인 진행 중에는 같은 요청을 반복하지 않는다. |
| HOST_PERMISSION_REQUIRED | 전송 전 권한 오류에 한해 같은 명령을 호스트 권한으로 한 번 재시도한다. LOCK_UNAVAILABLE이면 잠금을 보존하고 상태를 확인한다. |
| TASK_EXPIRED | 입력 없이 5분이 지나 회수된 탭이다. lookup 또는 prepare로 현재 상태부터 다시 확인한다. |
| NEIS_SESSION_EXPIRED | 나이스 접속 종료 안내가 확인됐다. 새 업무를 시작할 때 실행기가 포털 상태를 확인하고 안전한 경우에만 다시 연결한다. 기존 업무는 저장 여부를 확인하고 입력을 자동 반복하지 않는다. |
| NEIS_EXTENSION_REQUIRED | 자동 접속 연장이 꺼져 있거나 실행기가 연장을 확인하지 못했다. 나이스의 연장 안내를 직접 확인한다. |
| TAB_DIALOG_BLOCKED, TAB_LOAD_TIMEOUT, TAB_NAVIGATION_TIMEOUT | 일반 확인창, 화면 준비 지연, 페이지 이동 지연을 구분한다. `status`의 `connected`는 실행기 연결이고 `neis`와 `ready`가 나이스 화면 상태다. 기존 실행기에서 TAB_NOT_READY가 나오면 `portal --input=-`에 `{"op":"neisAccess"}`를 보내 주 화면을 확인한다. |
| SESSION_BUSY, TASK_ACTIVE, TAB_LIMIT | 진행 중인 작업과 탭을 확인한다. 다른 업무는 건드리지 않고 같은 건은 현재 탭에서 이어간다. |
| MANUAL_CONTROL, VIEW_CHANGED | 직접 입력을 우선한다. 재위임 시 현재 탭과 입력값을 다시 읽는다. 중단된 저장·출력은 자동 반복하지 않는다. |
| 메뉴·항목을 찾지 못함 | 상위 메뉴가 펼쳐졌는지와 로딩 여부를 확인하고 현재 이름으로 좁혀 찾는다. 매뉴얼의 필요 메뉴가 보이지 않으면 메뉴명과 용도만 알린다. 권한 미부여를 단정하지 않는다. |
| ACTION_REFRESH_UNVERIFIED | 조회 조건과 현재 보이는 목록을 읽고 서버 갱신이 확인되지 않았음을 밝힌다. |
| 요청 응답 유실, 저장 여부 불명 | 목록과 상세에서 같은 건을 먼저 확인한다. 명령 전체를 다시 보내지 않는다. |
| 본문·붙임이 일부만 저장됨 | 기존 파일의 제목·접수번호·크기·형식을 먼저 대조한다. 원본 PDF를 직접 제공하지 않으면 그 사실을 안내한다. |
| 쪽지·첨부를 읽을 수 없음 | 관련 공문이나 로컬 사본을 확인한다. 꼭 필요한 원본만 요청한다. |

자동 접속 실패 시 다른 창의 로그인에 영향을 줄 수 있는 반복 인증을 피한다. 허용 창은 사이트와 용도가 확인된 경우에만 사용자가 판단하도록 한다. [화면 명령](actions.md)과 [확인 기준](README.md)에 따라 검증하지 못한 부분을 구분해 보고한다.

## 나이스 자동 접속 연장

자동 연장을 원하면 설치 폴더의 `my/neis-session.json`에 `{"extendOnRequest":true}`를 저장한다. 파일이 이미 있으면 `extendOnRequest` 항목만 바꾼다. 끄려면 값을 `false`로 바꾼다.

설정하면 요청받은 나이스 작업을 처리하는 도중 공식 연장 안내가 떠 있을 때 실행기가 한 번 연장한다. 직접 조작 중이면 사용자에게 제어권을 둔다. 이미 종료된 세션은 위의 `NEIS_SESSION_EXPIRED` 절차를 따른다.

## 설치·로그인 점검

- HOST_MEMORY_UNAVAILABLE, EDGE_MEMORY_UNAVAILABLE, HOST_RESOURCES_UNAVAILABLE은 실제 실행 자원 오류다. RAM 크기만 보고 업무를 거절하지 않는다. 기존 연결 상태를 먼저 확인하고, 사용자의 앱을 임의로 닫지 않는다. 전송 후 응답이 없으면 같은 건을 조회한 후 판단한다.
- CERT_LIST_EMPTY는 포털 인증서 목록이 비어 있는 경우다. CERT_SELECTION_REQUIRED는 일치하는 항목을 하나로 정할 수 없는 경우다. 임의 선택하지 않는다.
- AUTH_NOT_CONFIRMED는 인증 전송 후 로그인 완료가 확인되지 않은 상태다. 암호를 반복 제출하지 않는다. 설치 점검은 설정과 연결을 구분해서 알린다.

에듀파인에서 이 기기의 앱 연결을 계속 허용하겠다고 사용자가 정한 경우에만 설치 루트에서 `./scripts/setup-neis.ps1 -KlefDevice Remember`를 한 번 실행한다. 철회는 `-KlefDevice Forget`이다. 다음 전용 Edge 시작부터 klef.gwe.go.kr의 이 PC 연결에만 적용한다. 외부 앱 실행과 다른 기기 접근은 포함하지 않는다.


새 설치 시 전용 Edge가 시작되기 전에 등록·서명을 확인해 에듀파인 WXSClient만 자동 허용한다. 이전 설치에서 허용을 요청하면 `./scripts/setup-neis.ps1 -WxsProtocol Auto`로 다음 시작에 적용한다. 철회는 창을 닫은 상태에서 `-WxsProtocol Forget`. 기기 접근 권한과 별개다. WXS_VIEWER_NOT_READY이면 기존 창·등록·서명을 먼저 확인한다.

전용 Edge는 마지막 탭 종료까지 유지한다. mainClosed는 나이스 메인 탭이 없다는 뜻이다. 배정된 탭은 계속 사용하고 새 메인은 필요할 때만 연다. PORTAL_HOME_CLOSED 또는 PORTAL_LOGIN_EXPIRED는 로그인 허용 범위에서 portal --input=-에 `{"op":"restoreLogin"}`을 한 번 보낸다. 같은 전용 세션에서 닫혔거나 만료된 포털 홈만 복구한다. SESSION_BUSY·직접 조작·이전 실행기면 기존 창과 미저장 작업을 보존한다. 성공 후 실패한 조회만 재개하고 변경은 현재 상태부터 대조한다.
