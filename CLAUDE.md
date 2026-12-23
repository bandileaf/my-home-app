# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

FamilyHub: a home hub for sharing all the software a family needs. `media` is the main utility app (`family_media.exe`) and `bulletin` is the family notice board (`family_bulletin.exe`). Each app manages its own updates independently.

## 실행 환경 구분 (중요)

- **이 프로젝트(`D:\Workspace\my_home_app`)는 개발·테스트 공간**이다. 코드 수정, 빌드, 테스트만 여기서 한다.
- **실제 동작 확인과 로그 확인은 실행 중인 exe의 실제 설치 위치에서 한다.** 이 프로젝트의 `release/` 폴더는 빌드 산출물일 뿐 운영 환경이 아니다.
- `settings.json`/`log/`/`webview-data/` 경로는 코드에 하드코딩된 것이 아니라 실행 중인 exe와 같은 폴더로 매번 계산된다 (`bulletin/src-tauri/src/lib.rs`의 `run()`, `std::env::current_exe().parent()` 기준). 실제 위치는 고정된 경로를 가정하지 말고 `Get-Process family_bulletin | Select-Object Path` 로 직접 확인한다.

## Rules

- **When a tag is needed, confirm the version number with the user first, then you may create and push it yourself.**
- **When editing settings.json fields, always update README.md too.**
- **Always write a plan and get approval before editing any code.** Order: plan → approval → code edit → build. Never skip steps.
- **Never commit `hub.supabase.url`, `hub.supabase.key`, `hub.supabase.web.url`, or `hub.supabase.web.key`.** These live only in the local settings.json on each machine.

## Repository Structure

```
my-home-app/
├── settings.json         ← local config (gitignored — contains Supabase credentials)
├── media/                ← utility app (Tauri v2, Rust + React → family_media.exe)
│   ├── index.html        ← 진입점 HTML
│   ├── src-ui/           ← React 프론트엔드
│   │   ├── main.tsx, App.tsx, bridge.ts
│   │   ├── shell/        ← ActivityBar, MenuBar, TabBar, StatusBar, PlayerBar
│   │   └── panels/       ← EditorPanel, MusicSearchPanel, YoutubeSearchPanel, ConvertPanel
│   ├── src-tauri/        ← Rust 백엔드
│   │   └── src/
│   │       ├── lib.rs    ← AppState, 모든 명령
│   │       └── core/     ← system, db, indexer, search, bins, youtube, convert
│   └── package.json
├── media_backup/         ← 구 Electron 소스 보존
├── bulletin/             ← family notice board (Tauri v2, Rust + React → family_bulletin.exe)
│   ├── index.html        ← 진입점 HTML
│   ├── src-ui/           ← React 프론트엔드
│   │   ├── main.tsx      ← label='main'→App, label='toast'→ToastApp
│   │   ├── App.tsx
│   │   ├── Toast.tsx     ← 토스트 알림 창 (동적 생성/삭제)
│   │   ├── hooks/        ← useNotices, useChat, useSchedules, useUsers
│   │   └── components/   ← NoticePage, ChatPage, CalendarPage, AdminPage, Sidebar 등
│   ├── src-tauri/        ← Rust 백엔드
│   │   └── src/
│   │       ├── lib.rs    ← AppState, 명령 등록, 폴링, 제어 서버
│   │       ├── core/     ← system, db, http, notify, scheduler, update, window
│   │       └── modules/  ← notice, chat, calendar, user, admin
│   └── package.json
├── terminal/             ← 독립 터미널 (Tauri v2, Rust + React → family_terminal.exe, 릴리즈 미포함)
│   ├── vendor/xterm.js/  ← xterm.js 6.0.0 소스 (직접 수정 가능, VENDOR.md 참고)
│   ├── src-ui/           ← React: 탭, 분할, 프로필, 검색
│   └── src-tauri/        ← Rust: portable-pty, 셸 감지
└── .github/
    └── workflows/release.yml  ← auto build + release on tag push
```

## Release Flow

1. Push code changes via `git push`
2. Push a tag → GitHub Actions runs (windows-2022 runner)
3. Release artifacts:
   - `family_bulletin.zip` — `family_bulletin.exe`
   - `family_media.zip` — `family_media.exe`
   - `family_foldersize.zip` — `family_foldersize.exe`
   - `family_pdf.zip` — `family_pdf.exe`, `pdfium.dll` (chromium/8165, CI 에서 받음), `ai_connector/claude_connector.py` (api_key.txt 는 넣지 않는다)
   - `family_terminal.zip` — `family_terminal.exe`

### installer 만 따로 릴리즈

- 태그 `installer-v<버전>` (예: `installer-v0.1.0`) 을 push 하면 `.github/workflows/release-installer.yml` 이 installer 만 빌드해 `family_installer.zip` 하나를 올린다.
- 이 릴리즈는 `latest` 로 표시하지 않는다. 옛 bulletin 이 `releases/latest` 에서 `family_bulletin.zip` 을 찾기 때문이다.
- 태그에서 뽑은 버전을 `package.json`, `tauri.conf.json`, `Cargo.toml` 에 치환한다 (exe 파일 버전의 원천).
- Actions 의 수동 실행(`workflow_dispatch`) 은 빌드만 하고 릴리즈는 올리지 않는다.

## How Self-Update Works

- **media**: `media/src-tauri/src/core/update.rs` (미구현 — TODO)
- **bulletin**: `bulletin/src-tauri/src/core/update.rs` (Rust)

```
app starts
  1. settings.json 없음 → 관리자 대기 화면 (제어 서버는 실행 중)
  2. hub.auto-update 확인 → false면 스킵
  3. GitHub API로 최신 릴리즈 태그 조회
  4. hub.tag 와 다르면 → hub.<appKey>.zip 다운로드
     (bulletin: hub.bulletin.zip / media: hub.media.zip)
  5. 압축 해제 → <exe>_update.bat 실행
  6. 배치: 앱 종료 → exe 교체 → 재시작
  7. hub.tag 갱신
```

## bulletin: Test-Control Server (port 61811)

`bulletin/src-tauri/src/lib.rs`의 `run_test_control` — `127.0.0.1` 전용, bulletin-test 에이전트가 UI를 클릭 없이 구동하기 위한 서버. `GET /status`, `POST /test-action` (`{"id": "..."}`) → 해당 id로 등록된 실제 버튼 핸들러 실행 (`src-ui/test_action.ts`의 `useTestAction`). id 추가는 실제 핸들러 옆에 `useTestAction` 한 줄.

## bulletin: Control Server (port 61799)

`bulletin/src-tauri/src/lib.rs` — 모든 클라이언트가 시작 시 자동으로 HTTP 서버 실행.

- `GET /status` → `{ deviceId, hostname, version, has_settings, disabled }`
- `GET /settings` → settings.json 내용
- `GET /log` → 로그 파일 내용
- `POST /settings` → settings.json 교체 후 `settings_changed` 이벤트 emit
- `POST /restart` → 앱 재시작
- `POST /update` → hub.tag 초기화 후 재시작
- `POST /disable` / `POST /enable` → 비활성화/활성화

## bulletin: Admin Panel

`hub.app.bulletin.admin: true` (로컬 settings.json에만) → Shield 아이콘 표시.
`bulletin/src-tauri/src/modules/admin.rs` — 서브넷 스캔 + 원격 명령 전송.

## bulletin: Bootstrap (No settings.json)

- 창 즉시 표시 (트레이 숨김 없음)
- `NoSettingsPage` 렌더링
- 제어 서버 실행 → 관리자가 `POST /settings` 전송 → 앱 자동 재시작

## bulletin: Tray Behavior

- settings.json 있음: 시작 시 창 숨김 (트레이 상주)
- X 버튼: 창 숨김 (종료 아님)
- 트레이 클릭: 창 표시
- 종료: 트레이 우클릭 메뉴 → 종료

## Dev Commands

```bash
cd bulletin
npm run dev          # Tauri dev (http://localhost:1420)
npm run build:exe    # exe만 빌드 → release/ 복사

cd media
npm run dev          # Tauri dev (http://localhost:1420)
npm run build:exe    # exe만 빌드 → release/ 복사
npx tsc --noEmit    # TypeScript 체크

cd terminal
npm run dev          # Tauri dev (http://localhost:1420)
npm run build:exe    # exe만 빌드 → release/ 복사
```

> **빌드 주의 (bulletin & media 공통)**: 반드시 `npm run build:exe`를 쓸 것.
> `cargo build --release` 직접 실행 시 프론트엔드가 embed되지 않아 앱이 localhost에 연결을 시도한다.

## UI Icons

Use **lucide-react** only. No custom SVG icons.

Exception: `terminal` 의 프로필 아이콘 선택기는 Segoe Fluent Icons (시스템 글꼴) 와 `terminal/src-ui/assets/icons/*.svg` (Family icon) 도 제공한다.

## Naming Conventions

- Functions: `<verb>_<noun>` (e.g., `play_track`, `load_file`, `scan_subnet`)
- No `static`. No global variable references in functions — pass all dependencies as parameters.

## App Color Themes

- bulletin → 보라색 (purple, `#a78bfa`)
- media → 파란색 (blue)
- 아이콘·CSS·토스트 모두 동일 기준 적용
