# CLAUDE.md

FamilyHub: 가족이 쓰는 소프트웨어 모음. Tauri v2 앱(Rust + React) 6개를 `release/` 로 빌드한다. 동작 설명은 `README.md`, bulletin 세부는 `bulletin/bulletin.md` 를 본다.

## Rules

- **태그가 필요하면 버전을 사용자에게 먼저 확인받은 뒤 만들고 push 한다.** 태그는 한 번에 하나씩 push 한다 (한 번에 3개를 넘으면 GitHub Actions 가 실행되지 않는다).
- **settings 항목을 바꾸면 README.md 도 같이 고친다.**
- **코드를 고치기 전에 계획을 쓰고 승인받는다.** 순서: 계획 → 승인 → 코드 수정 → 빌드.
- **`hub.supabase.url`, `hub.supabase.key`, `hub.supabase.web.url`, `hub.supabase.web.key` 는 절대 커밋하지 않는다.** 각 PC 의 로컬 bulletin-settings.json 에만 둔다.

## 실행 환경

- 이 폴더는 개발·테스트 공간이다. 실제 동작·로그 확인은 실행 중인 exe 의 설치 위치에서 한다 (`release/` 는 빌드 산출물일 뿐 운영 환경이 아니다).
- `settings`, `Cache/` 경로는 exe 와 같은 폴더로 매번 계산된다. 로그는 `Cache\log\family_<앱>.log`, 임시 파일은 `Cache\tmp\` 에 둔다. 위치를 가정하지 말고 `Get-Process <exe> | Select-Object Path` 로 확인한다.
- 모든 앱이 `Cache\webview-data` 를 공유한다 (terminal 관리자 모드만 `webview-data-admin`).

## 앱

| 폴더 | exe | 설정 파일 | 메모 |
|------|-----|-----------|------|
| `bulletin` | `family_bulletin.exe` | `bulletin-settings.json` | 가족 게시판. 보라색 `#a78bfa` |
| `media` | `family_media.exe` | `media-settings.json` | 음악 검색·변환. 파란색. 인덱스는 `Cache\media\`, 도구는 `Data\media\` |
| `foldersize` | `family_foldersize.exe` | | 폴더 용량 |
| `pdf` | `family_pdf.exe` | | PDF 뷰어. `Data\pdf\` 에 `pdfium.dll`, `session.toml`, `claude_connector.py` (zip 에 포함, 소스는 `pdf/Data/`) |
| `terminal` | `family_terminal.exe` | `terminal-settings.json` | 독립 터미널. `Data\terminal\uart.ps1` (zip 에 포함, 소스는 `terminal/Data/`) |
| `installer` | `family_installer.exe` | `installer-settings.json` | 위 앱들을 GitHub 릴리즈에서 설치·업데이트 |

앱끼리 설정 파일·코드·데이터를 공유하지 않는다 (WebView 캐시 폴더만 예외). 독립성은 `.claude/agents/app-independence-checker.md` 에이전트로 검사한다.

## Data 와 아이콘

- `<앱>/Data/`: 그 앱의 릴리즈 zip 에 `Data\<앱>\` 로 풀리는 파일 (`pdf/Data/claude_connector.py`, `terminal/Data/uart.ps1`). 새 파일을 zip 에 넣으려면 여기 두고 두 워크플로(`release.yml`, `release-app.yml`)에 복사 줄을 추가한다. 키·토큰 파일(`api_key.txt`, `claude_token.txt`)은 `.gitignore` 로 막혀 있다.
- 루트 `icons/<앱>/app-icon.svg`: 아이콘 원본(참고·재생성용, 빌드는 읽지 않는다. 빌드가 쓰는 것은 각 `src-tauri/icons/` 의 5개 파일). 앱 폴더에서 `npx tauri icon ..\icons\<앱>\app-icon.svg -o src-tauri\icons` 로 PNG·ico·icns 를 만든다. 이때 함께 생기는 `Square*Logo.png`, `StoreLogo.png`, `64x64.png`, `android/`, `ios/` 는 `.gitignore` 로 막혀 있어 올라가지 않는다. `icons/bulletin`, `icons/pdf` 의 `android/`, `ios/` 는 예전에 올라가 있던 모바일 아이콘 보관본이다.
- `icons/terminal/family/<종류>/`: terminal 프로필 아이콘(family) 원본 보관본. 빌드는 읽지 않고, 앱이 쓰는 것은 `terminal/src-ui/assets/icons/` 이다. 추가·삭제는 두 곳을 같이 맞춘다.

## 릴리즈

- 태그 `v<버전>`: bulletin, media, foldersize, pdf, terminal 을 모두 빌드한다 (`release.yml`). 이 릴리즈만 `latest` 가 된다.
- 태그 `<앱>-v<버전>`: 그 앱 하나만 빌드한다. `bulletin|media|foldersize|pdf|terminal` 은 `release-app.yml`, `installer` 는 `release-installer.yml`. `latest` 로 표시하지 않는다 (옛 bulletin 이 `releases/latest` 에서 `family_bulletin.zip` 을 찾기 때문).
- 태그 `bulletin-latest-v<버전>`: bulletin 만 빌드해 `v<버전>` 릴리즈를 만들고 `latest` 로 표시한다 (`release-bulletin-latest.yml`). 옛 bulletin 이 `releases/latest` 로 새 bulletin 을 받게 할 때만 쓴다. 버전은 현재 latest(`v0.0.56`)보다 커야 한다.
- 앱별 릴리즈는 태그의 버전을 `package.json`, `tauri.conf.json`, `Cargo.toml` 에 넣는다. Actions 수동 실행은 빌드만 하고 올리지 않는다.
- installer 는 앱의 `<앱>-v...` 태그가 있으면 그 중 최신을, 없으면 전체 릴리즈(`v...`)에서 최신을 쓴다. 판단 기준은 git 태그이며 앱 내부 버전은 보지 않는다.
- bulletin 자체 업데이트: `bulletin/src-tauri/src/core/update.rs` (`hub.tag` 와 `bulletin-v*` 태그 중 최신을 비교, 없으면 알 수 없음으로 보고 업데이트). media 에는 업데이트 코드가 없다.

## 개발

- exe 는 반드시 `npm run build:exe` 로 빌드한다 (`cargo build --release` 직접 실행은 프론트엔드가 embed 되지 않는다). 확인은 `npx tsc --noEmit`.
- `release/` 로 복사하기 직전에만 실행 중인 exe 를 종료한다. 내가 띄운 프로세스만 종료한다.
- UI 테스트는 CDP 로 한다 (`WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=<포트>`). 모든 앱이 브라우저 프로세스를 공유하므로 같은 폴더의 앱은 인수를 맞춘다.
- 새로 쓰는 코드에는 주석을 넣지 않는다.
- 파일이 1000줄을 넘으면 코드를 늘리기 전에 사용자에게 처리 방법(분리 방식 등)과 추천안을 제시하고 선택을 받는다.

## 규칙

- 아이콘은 **lucide-react** 만 쓴다. (예외: `terminal` 의 프로필 아이콘 선택기는 Segoe Fluent Icons 와 `terminal/src-ui/assets/icons/*.svg`)
- 함수 이름은 `<동사>_<명사>` (`play_track`, `scan_subnet`). `static` 과 전역 변수 참조를 쓰지 않고 의존성은 인자로 넘긴다.
- 테스트용 요소에는 `data-testid="<동작>-<대상>"` (kebab-case, 항목별은 id 접미사) 를 붙인다.
