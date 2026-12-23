# Tauri + React + Typescript

This template should help get you started developing with Tauri, React and Typescript in Vite.

## Recommended IDE Setup

- [VS Code](https://code.visualstudio.com/) + [Tauri](https://marketplace.visualstudio.com/items?itemName=tauri-apps.tauri-vscode) + [rust-analyzer](https://marketplace.visualstudio.com/items?itemName=rust-lang.rust-analyzer)


## 동작 메모 (CLAUDE.md 에서 옮김)

### 테스트 제어 서버 (포트 61811)

`src-tauri/src/test_control.rs` 의 `run_test_control`. `127.0.0.1` 전용이며 bulletin-test 에이전트가 UI 를 클릭 없이 구동하기 위한 서버다.
`GET /status`, `POST /test-action` (`{"id": "..."}`) → 해당 id 로 등록된 실제 버튼 핸들러를 실행한다 (`src-ui/test_action.ts` 의 `useTestAction`). id 를 추가하려면 실제 핸들러 옆에 `useTestAction` 한 줄을 넣는다.
(제어 서버 61799 는 루트 `README.md` 와 `bulletin.md` 참고.)

### 관리자 패널

로컬 `bulletin-settings.json` 에 `hub.app.bulletin.admin: true` 를 넣으면 Shield 아이콘이 보인다. 구현은 `src-tauri/src/modules/admin.rs` (서브넷 스캔 + 원격 명령 전송).

### 부트스트랩 (bulletin-settings.json 없음)

창을 바로 띄우고(트레이 숨김 없음) `NoSettingsPage` 를 보여 준다. 제어 서버는 실행 중이라서, 관리자가 `POST /settings` 를 보내면 앱이 자동으로 재시작한다.

### 트레이 동작

- bulletin-settings.json 있음: 시작 시 창을 숨기고 트레이에 상주한다.
- X 버튼은 창 숨김이다(종료 아님). 트레이 클릭은 창 표시, 종료는 트레이 우클릭 메뉴.
