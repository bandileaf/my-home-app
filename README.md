# FamilyHub

가족이 함께 사용하는 홈 허브. 두 개의 앱으로 구성된다.

| 앱 | 실행 파일 | 설명 |
|----|-----------|------|
| `media` | `family_media.exe` | 음악 검색·재생, YouTube 다운로드 등 미디어 유틸리티 |
| `bulletin` | `family_bulletin.exe` | 가족 알림장, 채팅, 공지 게시판 |

---

## bulletin-settings.json

`family_bulletin.exe` 옆에 위치. 예전 이름 `settings.json` 이 있고 `bulletin-settings.json` 이 없으면 시작할 때 `bulletin-settings.json` 으로 이름을 바꾸며, 이후에는 `bulletin-settings.json` 만 쓴다. **없으면 관리자에게 문의 화면이 표시되며 관리자가 원격으로 전송할 때까지 대기한다.**
JSONC 형식 (`//` 주석, 마지막 쉼표 허용).

**실행 인수**: `family_bulletin.exe --update_ver <태그>` 는 창을 띄우지 않고 `hub.tag` 만 그 태그로 바꾼 뒤 종료한다 (성공 0, 실패 1). 설정 파일이 없으면 만들지 않고 실패한다. 다른 키는 그대로 둔다.

### 전체 항목

| 키 | 타입 | 설명 |
|----|------|------|
| `hub.repo` | `string` | GitHub 저장소 (`owner/repo`) |
| `hub.auto-update` | `boolean` | `false` 이면 자동 업데이트 건너뜀 |
| `hub.tag` | `string` | 현재 설치된 릴리즈 태그 (`bulletin-v0.0.1` 형식). 없으면 알 수 없음(0.0.0)으로 보고 최신으로 업데이트한다. 업데이트 후 자동 갱신 |
| `hub.supabase.url` | `string` | Supabase 프로젝트 URL — **커밋 금지** |
| `hub.supabase.key` | `string` | Supabase anon key — **커밋 금지** |
| `hub.app.bulletin.admin` | `boolean` | `true` 이면 관리자 패널 활성화 (해당 기기 로컬에만 설정) |
| `hub.app.bulletin.autostart` | `boolean` | `true` 이면 Windows 시작 시 자동 실행 등록, `false` 이면 해제 |
| `hub.bulletin.bg-poll-min` | `number` | 대화방이 닫혀있을 때 백그라운드 알림용 폴링 간격 (분 단위, 기본값 10) |
| `hub.bulletin.port` | `number` | 제어 서버 포트이자 다른 기기로 보내는 알림·관리 요청의 포트 (기본값 61799). 테스트 서버 포트는 이 값 + 12. 시작할 때만 읽는다 |
| `hub.bulletin.bind` | `string` | 제어 서버가 묶이는 주소 (기본값 `0.0.0.0`). 테스트용 |
| `hub.bulletin.scan-prefix` | `string` | 관리자 네트워크 스캔 대상의 앞 3자리 (예: `127.0.0`). 비우면 로컬 IP 의 서브넷. 테스트용 |
| `hub.supabase.web.url` | `string` | (admin 기기용) keepalive 대상 외부 Supabase 프로젝트 URL — **커밋 금지** |
| `hub.supabase.web.key` | `string` | 위 프로젝트의 publishable key — **커밋 금지** |

### 예시

```jsonc
{
  "hub.repo": "owner/my-home-app",
  "hub.auto-update": true,
  "hub.tag": "bulletin-v0.0.1",
  "hub.supabase.url": "https://xxxx.supabase.co",
  "hub.supabase.key": "sb_publishable_xxxx"
}
```

---

## 릴리즈 파일 구성

| 파일 | 내용 |
|------|------|
| `family_bulletin.zip` | `family_bulletin.exe` |
| `family_media.zip` | `family_media.exe` |
| `family_foldersize.zip` | `family_foldersize.exe` |

---

## 자동 업데이트 흐름

각 앱이 **독립적으로** 업데이트한다.

```
앱 시작
  1. bulletin-settings.json 없음 → 관리자 대기 화면 표시 (제어 서버는 계속 실행)
  2. bulletin-settings.json 있음 → hub.auto-update 확인
  3. false → 업데이트 건너뜀
  4. GitHub API로 릴리즈 목록 조회 → bulletin-v<버전> 태그 중 가장 큰 것만 최신으로 본다
  5. hub.tag 가 없거나 최신보다 작으면 → family_bulletin.zip 다운로드
  6. 압축 해제 → <exe명>_update.bat 생성 및 실행
     (예: family_bulletin_update.bat)
  7. 배치 파일: 앱 종료 → exe 교체 → 재시작
  8. hub.tag 갱신
  토스트 창(우측 하단): bulletin=보라색, media=파란색
```

---

## bulletin 제어 서버 (포트 61799)

모든 bulletin 인스턴스가 시작 시 자동으로 HTTP 서버를 띄운다.
관리자 패널에서 원격 제어에 사용한다.

| 메서드 | 엔드포인트 | 설명 |
|--------|-----------|------|
| GET | `/status` | deviceId, hostname, version, has_settings, disabled 반환 |
| GET | `/settings` | bulletin-settings.json 반환 (없으면 `{}`) |
| GET | `/log` | 로그 파일 반환 |
| POST | `/settings` | bulletin-settings.json 교체 (재시작 없음) |
| POST | `/restart` | 앱 재시작 |
| POST | `/update` | hub.tag 삭제 후 재시작 → 강제 업데이트 |
| POST | `/disable` | hub.disabled=true 저장 (관리자 기기 제외) |
| POST | `/enable` | hub.disabled 제거 |

---

## 관리자 패널

로컬 `bulletin-settings.json`에 `"hub.app.bulletin.admin": true` 를 추가하면
사이드바에 Shield 아이콘이 나타난다.

- **네트워크 스캔**: 로컬 서브넷(포트 61799)에서 기기 검색. 스캔 중 현재 탐색 IP 실시간 표시
- **재시작**: 명령 전송 → `/status` 폴링(600ms 간격, 최대 15초) → 복귀 확인 후 완료 표시
- **업데이트 강제**: hub.tag 삭제 후 재시작 → 최신 버전 자동 다운로드
- **정지 / 해제**: hub.disabled 토글 (정지 시 자동 재시작 포함)
- **가져오기**: 선택 기기의 bulletin-settings.json을 에디터로 불러옴
- **내보내기**: 에디터 내용을 선택 기기에 전송
- **로그 보기**: 선택 기기의 로그 파일 표시
- **전체 재시작 / 전체 업데이트**: 스캔된 모든 기기에 일괄 실행

### 외부 Supabase 프로젝트 keepalive

`hub.app.bulletin.admin: true` 인 기기는 **4시간마다** `hub.supabase.web.url`/`hub.supabase.web.key`로
지정한 외부 Supabase 프로젝트에 핑(`GET /rest/v1/`)을 보낸다. 무활동 기간이 길어지면 프로젝트가
자동 정지(pause)되는 걸 막기 위한 것으로, 둘 중 하나라도 비어 있으면 조용히 건너뛴다.

---

## media-settings.json (media 전용)

`family_media.exe` 옆에 위치하며 bulletin 의 `bulletin-settings.json` 과는 완전히 별개다. 인덱스는 `Cache\media\indexing.db`, 내려받은 도구는 `Data\media\` 에 만들어지고 위치는 설정으로 바꿀 수 없다. 옛 위치(exe 옆 `bins\`, `Cache\media\bins\`)에 있으면 시작할 때 옮긴다. 없으면 알림에서 기본 파일을 만들 수 있다. JSONC 가 아닌 일반 JSON.

| 키 | 타입 | 설명 |
|----|------|------|
| `musicSearch.searchDirectories` | `string[]` | 인덱싱할 폴더 경로 목록 |
| `musicSearch.exclude` | `{ [glob]: boolean }` | `true` 인 패턴 제외 |
| `musicSearch.downloadDirectory` | `string` | YouTube 다운로드 저장 경로 (비면 exe 옆 `Downloads`) |
| `musicSearch.ytdlpPath` / `ffmpegPath` / `mp3valPath` | `string` | 각 도구의 경로 (비면 `Data\media`) |
| `media.bins` | `array` | 내려받을 도구 목록 (`url`, `exes`, `version`). 기본 파일에 yt-dlp, ffmpeg, mp3val 이 들어 있다 |

---

## pdf (PDF 뷰어)

`family_pdf.exe` 하나로 동작한다. 설정은 `Data\pdf\session.toml` 에 저장되고, 닫을 때 기록된다. `family_pdf.exe 파일.pdf` 처럼 PDF 경로를 인수로 주면 그 파일이 열린다 (이미 실행 중이면 기존 창에 탭이 추가된다).

| 키 | 값 | 설명 |
|----|----|------|
| `meta_store` | `"embedded"` (기본) / `"standard"` | 스티키 노트·북마크·형광펜·펜·AI 대화·AI 개요를 어디에 저장할지. Settings 화면에서 바꾼다 |

- `embedded`: 위 데이터를 JSON 하나로 묶어 PDF 안의 첨부파일 `family_pdf_meta.json` 에 넣는다. Save 를 누르면 기존 PDF 바이트는 그대로 두고 뒤에 덧붙이기만 한다 (증분 저장). 따로 파일을 만들지 않는다. 암호가 걸린 문서, 암호를 빼고 저장하는 경우, 표준 주석을 건드린 문서는 pdfium 이 전체를 다시 쓴다.
- `standard`: 스티키 노트·북마크는 PDF 표준 Text 주석으로, 형광펜·펜은 페이지 본문 도형으로 저장한다. 다른 뷰어에서도 보이지만 북마크는 `[!mark]` 접두어가 함께 보인다. AI 데이터는 첨부파일로 들어간다. Save 때 pdfium 이 PDF 전체를 다시 쓴다.
- 이미 저장된 데이터(표준 주석, 첨부 `family_pdf_meta.json`, 예전 `<파일>.pdf.meta`)는 어느 모드에서든 합쳐서 보여 준다. 저장 방식을 바꿔도 이전 데이터를 옮기지는 않는다. 앱은 `family_pdf_meta.json` 이라는 이름의 첨부만 자기 것으로 읽고 쓰며, 다른 첨부는 건드리지 않는다.
- 탭 줄에서 탭을 끌어 놓으면 순서가 바뀌고, 다음에 켤 때도 그 순서로 열린다. 탭을 **창 밖으로** 끌어 놓으면(탭이 둘 이상일 때) 놓은 자리에 새 창이 뜬다. 새 창은 `family_pdf.exe` 를 한 번 더 실행한 **독립 프로세스**라서 원래 창을 닫아도 계속 실행되고, 같은 파일을 연 뒤 원래 탭은 닫힌다. 저장하지 않은 변경이 있는 탭은 떼어내지 않고 먼저 저장하라고 알린다. 암호 PDF 는 새 창에서 암호를 다시 묻는다. 창 밖으로 나가면 창 테두리가 붉게 깜빡이고 "Release to open in a new window" 문구가 뜨며 커서가 바뀐다. 끄는 도중 Esc 로 취소한다.
- 새 창을 여는 내부용 실행 인수: `--detached`(single-instance 로 합쳐지지 않고, `session.toml` 의 탭을 복원하지도 쓰지도 않는다), `--pos x,y`(창을 둘 화면 위치, 실제 픽셀). 설정 파일 키는 늘지 않는다. 떼어낸 창에서 바꾼 설정은 저장되지 않는다.
- 글자 상자(툴바 `T`, Add Text): 켜고 페이지를 클릭하면 그 자리에 점선 입력 상자가 열리고, 위 도구줄에서 글자색(`A` 옆 `v` 를 누르면 12색 팔레트와 `More colors...` 로 윈도우 색 선택기)·크기(±2pt)를 바꾸거나 삭제하고, 왼쪽 손잡이로 옮긴다. 상자 밖을 클릭하거나 `Esc` 로 확정하고, `T` 가 켜진 상태에서 만든 상자를 클릭하면 다시 고친다. Embedded 모드는 `family_pdf_meta.json` 에, Standard 모드는 PDF 표준 FreeText 주석(`Contents`·`DA` 와 글자 윤곽선 모양)으로 저장해서 Edge 같은 다른 뷰어에서도 보인다. 글꼴 파일은 PDF 에 넣지 않아 파일이 거의 커지지 않는다. 열 때 PDF 안의 FreeText 주석(Edge 가 만든 것 포함)은 상자 목록으로 읽어 들이고, 저장할 때 다시 쓴다. 윈도우 `Fonts\malgun.ttf` 가 있어야 하고 없으면 `segoeui.ttf`, `arial.ttf` 를 쓴다.
- 링크: 링크 키(기본 `Left Ctrl`)를 누른 채 PDF 안의 링크 위에 마우스를 올리면 손 모양 커서가 되고, 링크 키+클릭하면 문서 안 링크는 그 쪽으로 바로 이동한다. 웹 주소(`http`/`https` 만)는 확인창을 거쳐 기본 브라우저로 연다. 형광펜·펜·지우개·글자 상자·편집 모드와 드래그 이동 중에는 링크를 열지 않는다. Outline 패널의 글자는 선택되지 않는다.
- 형광펜 드래그: 시작점에서 가장 가까운 글자부터 끝점에서 가장 가까운 글자까지 읽는 순서대로 칠한다. 첫 줄은 시작 글자부터 줄 끝까지, 가운데 줄은 줄 전체, 마지막 줄은 줄 처음부터 끝 글자까지이며 드래그 중 미리보기도 같다. 글자가 없는 쪽에서는 끈 사각형을 그대로 칠한다.
- 좌표는 페이지의 CropBox 왼쪽 아래를 원점으로 맞춰 쓴다. 글자 선택, I 빔, 링크, 형광펜, 스티키 노트, 북마크, 펜, 지우개, 글자 상자가 CropBox 가 `0,0` 에서 시작하지 않는 PDF 에서도 화면과 어긋나지 않는다. Standard 로 저장하는 주석은 PDF 의 절대 좌표(CropBox 원점을 더한 값)로 쓰고 읽을 때 다시 뺀다. Embedded 는 화면 기준 좌표를 그대로 저장한다. 예전에 CropBox 가 어긋난 PDF 에 Standard 로 저장한 주석은 화면 기준 좌표가 절대 좌표로 들어가 있어 이 앱에서 한 번 어긋나 보일 수 있다.
- 범위 마크: 툴바 병합 옆의 `[ ]` 버튼으로 글자 범위를 페이지를 넘어서 선택한다. 버튼을 누르고 글자 위를 클릭하면 시작 마크 `A`(파란 `[`)가 놓이고, 다시 눌러 클릭하면 끝 마크 `B`(주황 `]`)가 놓이며 둘 사이가 모두 선택(반투명 파랑)된다. 거꾸로 찍어도 앞쪽이 `A` 가 된다. 버튼 배지는 지정 중인 마크(`A`/`B`)와 완료(✓)를 보여 주고, 마크가 현재 페이지에 없으면 위쪽에 `A p.N ↑` 칩이 떠서 누르면 그 페이지로 간다. `Ctrl+C` 로 선택한 글자를 클립보드에 복사하며(범위 크기 제한 없음, 6,666쪽 전체 약 12초), `Esc` 나 완료 상태에서 버튼을 다시 누르면 마크가 사라진다. 마크는 탭별 화면 상태라서 저장하지 않고 탭을 닫으면 사라진다. 마크 지정 중에는 링크·Alt 복사·형광펜 드래그가 동작하지 않는다.
- 키 설정: Settings 의 `Keys` 에서 `Open links`(링크 키)와 `Copy text`(복사 키)를 각각 지정한다. 칩을 누른 뒤 원하는 키를 누르면 그 키가 지정되며, `Left Shift` 와 `Right Shift` 처럼 왼쪽·오른쪽을 구분한다. 앱이 이미 쓰는 키(`Esc`, `Enter`, `Backspace`, `Delete`, `Space`, `Tab`, 방향키, `Home`, `End`, `PageUp`, `PageDown`)와 다른 동작에 지정된 키는 `Invalid` 로 표시하고 받지 않는다. 칩 바깥을 누르면 입력 대기가 취소되고, 기본값이 아닐 때 나타나는 되돌리기 버튼으로 기본값(`Left Ctrl`, `Left Alt`)으로 돌아간다. 설정은 `session.toml` 의 `link_key`, `copy_key`(`KeyboardEvent.code` 값)로 저장된다. `Ctrl`+마우스 휠 확대는 이 설정과 무관하다.
- 텍스트 복사 모드: 복사 키(기본 `Left Alt`)를 누르면 상태 표시줄에 `Text copy mode` 가 뜨고 커서가 금지 아이콘으로 바뀌며, 글자 위에서는 I 빔이 된다. 그 상태에서 페이지를 끌면 글자가 파랗게 선택되고, 마우스를 놓으면 선택한 글자를 클립보드에 복사하며 `Copied to clipboard.` 알림이 잠시 뜬다. 끄는 도중 복사 키를 떼도 마우스를 놓을 때까지 선택 모드가 유지된다. 글자가 없는 곳을 누르기만 하면 `No text selected.` 를 알린다. 한 페이지 안에서만 선택하고, 형광펜·펜·지우개·글자 상자·편집 모드에서는 동작하지 않는다.
- 사이드바 패널(Outline, Thumbnails, Search, Sticky Notes, Bookmarks, Timeline)은 다른 패널로 옮겨 가거나 사이드바를 접었다 펴도 마지막 상태(검색어·옵션·결과, Outline 펼침 단계, 스크롤 위치 등)를 그대로 유지한다.
- Outline 패널의 `1 2 3 4 ..` 버튼은 그 단계까지만 펼친다(문서 목차 깊이만큼, 최대 3). `1` 은 맨 위 단계만 남기고, 옆의 `모두 열기`·`모두 닫기` 아이콘은 전체를 펼치거나 접는다. 마지막으로 누른 버튼이 눌린 상태로 표시된다.
- 확대·축소: 위쪽 `+`/`-` 버튼(한 번에 ±20 dpi) 외에 페이지 위에서 `Ctrl` + 마우스 휠을 올리면 확대, 내리면 축소한다(한 칸에 10%, 40~400 dpi). 프레젠테이션 모드에서는 쓰지 않는다.
- 한 쪽만 PDF 로 저장: 페이지를 우클릭하고 `Save PDF As...` 를 고르면 그 쪽만 담은 1쪽짜리 PDF 를 `<원본이름>_p<쪽번호>.pdf` 기본 이름으로 저장한다. 형광펜·메모·북마크·글자 상자는 들어가지 않고 원본을 덮어쓸 수도 없다. 우클릭 메뉴의 `Copy Image Link` 는 없앴다.
- 병합(툴바 Sticky Notes 버튼 오른쪽의 Merge PDFs, 열린 파일이 2개 이상일 때): 열린 모든 파일을 목록으로 보여 주고, 드래그 손잡이나 ↑↓ 버튼으로 순서를 바꾸고, 체크를 풀어 빼고, 저장 경로(기본은 첫 파일 폴더의 `merged.pdf`)를 정해 하나의 PDF 로 합친다. 원본은 건드리지 않고, 입력 파일과 같은 경로로는 저장할 수 없다. 저장하지 않은 변경은 마지막으로 저장한 내용이 합쳐지고, 비밀번호 파일은 비밀번호 없이 합쳐진다. 형광펜·메모·북마크(`family_pdf_meta.json`)는 합쳐지지 않는다.
- 프레젠테이션 모드(툴바의 Presentation Mode): 창을 전체화면으로 바꾸고 현재 쪽 **한 장만** 화면에 맞춰 가운데에 검은 배경으로 보여 준다. 다음 쪽은 클릭·`→`·`↓`·`PageDown`·`Space`·`Enter`·마우스 휠 아래, 이전 쪽은 우클릭·`←`·`↑`·`PageUp`·`Backspace`·휠 위, 처음/끝은 `Home`/`End`, 종료는 `Esc`. 오른쪽 아래에 쪽 번호(`3 / 58`)가 잠깐 보였다가 사라지고, 마우스를 2초 동안 움직이지 않으면 커서도 숨는다. 메모·북마크 아이콘은 숨기고 형광펜·펜·지우개 모드는 꺼진다.
- 전체를 다시 쓰는 저장은 열어 둔 원본 파일 위에 그대로 덮어쓴다. 저장 도중 pdfium 이 아직 읽지 않은 객체를 그 파일에서 읽으면 페이지가 깨지거나 첨부파일 내용이 비워질 수 있다 (추정 원인). 증분 저장(`embedded` 의 일반 Save)은 원본 바이트를 건드리지 않아 이 문제가 없다. 전체 재저장 뒤에는 로그(`Cache\log\family_pdf.log`)에 `save_pdf: 첨부 확인 ...` 과 페이지·첨부 손실 경고(`save_pdf: 경고`)가 남는다.

---

## terminal (독립 터미널)

Windows Terminal 과 비슷한 구성의 독립 실행 터미널. `family_terminal.exe` 하나로 동작한다. 아직 릴리즈에는 포함되지 않는다.

```bash
cd terminal
npm ci
npm run build:exe   # → release/family_terminal.exe
```

최소화 버튼 왼쪽의 토글 버튼으로 모드를 바꾼다. 항상 Tab 모드로 시작한다.

- **Tab 모드**: 선택한 탭 하나를 전체 화면으로 표시
- **Split 모드**: 탭 줄이 사라지고, 열려 있는 탭들(설정 포함)이 한 화면에 자동 배치된다 (2개 = 좌우, 3개 = 위 2 + 아래 1, 4개 = 2×2). 새 터미널 탭은 열 수 없고(`Ctrl+,` 설정은 열림), 탭이 모두 닫히면 Tab 모드로 돌아온다. 칸마다 제목줄 오른쪽의 X 로 그 칸(탭)을 닫는다. 칸의 제목줄을 다른 칸으로 끌어 놓으면 두 칸의 자리가 바뀌고, 끄는 동안 나타나는 상하좌우 점선 영역에 놓으면 그 칸이 해당 변을 통째로 차지한다

모니터가 2개 이상이면 모드 버튼 옆의 `⇄` 버튼으로 창을 다음 모니터로 옮길 수 있다.

**실행 인수**: `family_terminal.exe [--profile 프로필아이디] [파일 …]`. `--profile` 로 처음에 열 프로필을 정하고(없으면 `defaultProfile`, `startup` 이 `none` 이면 탭 없이 시작), 파일 경로를 넘기면 확장자에 따라 마크다운 미리보기·JSON 편집기 탭으로 연다(확장자 목록은 아래 `profiles.markdown`·`profiles.json`). 상대 경로는 실행한 폴더 기준이다. 열 수 있는 파일을 넘기면 기본 터미널 탭을 만들지 않고 그 파일만 연다 (`--profile` 을 함께 주면 그 프로필 탭도 연다).

**탭을 새 창으로 떼어내기** (Tab 모드): 탭을 탭 줄 아래로 50px 이상 끌어내거나 창 밖으로 끌어 놓으면, 놓은 자리에 새 창이 뜬다. 새 창은 `family_terminal.exe` 를 한 번 더 실행한 **독립 프로세스**라서 원래 창을 닫아도 계속 실행된다. 끄는 도중 Esc 로 취소한다. 설정 탭과 탭이 하나뿐일 때는 떼어낼 수 없다.

| 탭 | 새 창에서 | 원래 탭 |
|----|-----------|---------|
| 마크다운, JSON | 같은 파일을 연다 (저장하지 않은 변경이 있는 JSON 탭은 떼어내지 않고 먼저 저장하라고 알린다) | 닫는다 |
| 터미널 | 같은 프로필을 **같은 폴더에서 새 세션으로** 시작한다. 실행 중인 세션은 프로세스 사이로 옮길 수 없다 | 닫는다 (실행 중이던 세션은 끝난다) |

새 창을 여는 데 쓰는 내부용 실행 인수: `--detached`(기본 프로필 탭을 만들지 않고 넘긴 탭만 연다), `--pos x,y`(창을 둘 화면 위치, 실제 픽셀), `--cwd 폴더`(터미널이 시작할 폴더). `--profile`·파일 경로는 위와 같다. 설정 파일 키는 늘지 않는다.

| 조작 | 키 |
|------|----|
| 셸을 골라 새 탭 | `Ctrl+Shift+1` ~ `9` |
| 탭 닫기 | `Ctrl+Shift+W` |
| 설정 | `Ctrl+,` |
| 찾기 | `Ctrl+F` |
| 복사 / 붙여넣기 | `Ctrl+C`(선택 시) / `Ctrl+V`, 우클릭 |
| 글자 크기 (지금 탭만) | `Ctrl + +` / `Ctrl + -` / `Ctrl+0`(설정의 크기로 되돌림) |

### terminal-settings.json

설정 화면에서 바꾼 색, 글꼴, 아이콘, 탭 제목, 탭 색은 바로 적용되어 보이고, `저장`해야 파일에 남는다.

창은 하나씩 별도 프로세스라서, 각 창이 이 파일이 있는 폴더를 지켜보다가 다른 창이 저장해 파일이 바뀌면 다시 읽어 자기 화면에 적용한다(내가 저장한 것은 같은 내용이라 건너뛴다). 설정 탭이 열려 있는 창도 똑같이 바로 반영하며, 그 창에서 편집 중이던 값은 버리고 새 설정으로 다시 시작한다("다른 창에서 설정이 바뀌어…" 안내가 뜬다). 어느 프로세스에서 저장하든 모든 프로세스가 같은 규칙으로 따른다. 이미 시작한 터미널 세션의 시작 폴더·환경변수처럼 세션이 시작될 때 정해진 값은 바뀌지 않는다. 같은 파일을 여러 창이 저장하면 나중에 저장한 쪽이 파일 전체를 쓴다.

exe 옆에 저장된다. 없으면 기본값으로 동작하며, bulletin 의 `bulletin-settings.json` 과는 별개다.

| 키 | 타입 | 기본값 | 설명 |
|----|------|--------|------|
| `defaultProfile` | `string` | `powershell` | 새 탭의 프로필 id (`powershell`, `pwsh`, `cmd` 또는 직접 만든 프로필의 id) |
| `startup` | `default` \| `none` | `default` | 시작 시 기본 탭 열기 / 빈 화면 |
| `keybindings` | `{ [동작]: string }` | `{}` (동작별 기본 키) | 키 바인딩. 값은 `ctrl+alt+shift+<KeyboardEvent.code>` 형식(예: `alt+ArrowRight`), 빈 문자열이면 지정 안 함. Ctrl 또는 Alt 가 반드시 들어가야 하며(End·Home·PageUp·PageDown·F1~F12 는 단독 가능), 앱 고정 단축키(`Ctrl+Shift+W` 등)와는 겹칠 수 없다. 설정의 `작업` 페이지에서 바꾼다. 동작: `nextTab`(다음 탭으로 이동, 기본 `ctrl+Tab`), `scrollBottom`(맨 아래로 스크롤, `End` — 위로 올렸을 때만 가로채고 아니면 프로그램에 전달), `clearBuffer`(화면 지우기, `alt+Delete`), `fontIncrease`(글꼴 크기 늘리기, `ctrl+Equal` = Ctrl + +. Ctrl+Shift+=, Ctrl+숫자패드 + 도 같은 키로 본다), `fontDecrease`(줄이기, `ctrl+Minus`. 숫자패드 - 도 같다), `fontReset`(초기화, `ctrl+Digit0`), `commandPalette`(명령 팔레트 열기, 기본 `alt+Space`), `quickPalette`(빠른 팔레트 열기, 기본 `ctrl+Space`. `>` 메뉴 없이 자동 완성으로 바로 열고, 입력 줄에 이미 친 글자를 채워서 이어 완성), `nextMonitor`(다음 모니터로 이동)와 `prevMonitor`(이전 모니터로 이동)(기본은 Windows 기능인 Win+Shift+→/←를 안내로만 표시하며 값은 저장하지 않는다. 다른 키를 지정하면 그 키로 앱이 직접 이동) |
| `links` | `object` | 아래 "링크" 참고 | 터미널 출력의 링크를 클릭했을 때 동작. 설정의 `링크` 메뉴에서 바꾼다 |
| `profileOrder` | `string[]` | `[]` | 프로필 순서(프로필 id 목록). 설정의 프로필 목록을 끌어서 바꾸며, 목록에 없는 프로필은 원래 순서대로 뒤에 붙는다 |
| `fontFamily` | `string` | `Consolas, D2Coding, Malgun Gothic, monospace` | 글꼴 목록. 쉼표(반각 `,`)로 이어 적으면 왼쪽부터 차례로 찾아 설치된 첫 글꼴을 쓰고, 그 글꼴에 없는 글자만 다음 글꼴로 넘어간다. 마지막의 `monospace` 같은 일반 이름은 모두 없을 때의 시스템 대체 글꼴. 이름에 CSS 식별자로 쓸 수 없는 단어(숫자로 시작 등)가 있을 때만 따옴표가 필요하다 |
| `fontSize` | `number` | `14` | 글자 크기 px (8~40). 설정 화면에는 pt 로 표시. 탭을 열 때의 시작값이며, 글꼴 크기 키로 바꾼 크기는 그 탭 안에서만 쓰이고 저장하지 않는다(글꼴 크기 설정이 바뀌면 모든 탭이 설정 값으로 돌아온다) |
| `cursorStyle` | `bar` \| `block` \| `underline` | `bar` | 커서 모양 |
| `scheme` | `string` | `VS Code` | 색 구성표 (`VS Code`, `CGA`, `Campbell`, `Campbell Powershell`, `Dark+`, `Dimidium`, `IBM 5153`, `One Half Dark`, `One Half Light`, `Ottosson`, `Solarized Dark`, `Solarized Light`, `Tango Dark`, `Tango Light`, `Vintage`) |
| `foreground` `background` `selectionBackground` | `string` | 없음 | 색 구성표의 전경 / 배경 / 선택 배경을 재정의 (`#rrggbb`) |
| `fontWeight` | `number` | `400` | 글꼴 두께 (100~900) |
| `profiles` | `object` | `{}` | 프로필 id 별 설정 |

`profiles.<id>` 에서 사용하는 키:

| 키 | 타입 | 설명 |
|----|------|------|
| `cwd` | `string` | 시작 디렉터리. 없으면 사용자 폴더 |
| `inheritCwd` | `boolean` | 상위 프로세스 디렉터리 사용 |
| `fontFamily` `fontSize` `fontWeight` `scheme` `foreground` `background` `selectionBackground` `cursorStyle` | | 위 전체 설정 대신 사용할 모양 |
| `scrollback` | `number` | 스크롤 기록 줄 수 (기본 10000) |
| `term` | `string` | `TERM` 값 (기본 `xterm-256color`) |
| `busyStyle` | `off` \| `ring` \| `wave` \| `pulse` \| `braille` \| `bars` \| `orbit` \| `prompt` \| `breathe` \| `grid` | 작업 중일 때 이 프로필 탭의 아이콘 옆에 보이는 애니메이션. 기본 `braille`. 출력이 이어지거나, 프로그램이 보낸 제목이 점자 문자로 시작하면 작업 중으로 본다. 편집기 탭은 기본값을 쓴다. 예전 전체 설정의 같은 이름 키는 읽지 않는다 |
| `busyTone` | `normal` \| `soft` \| `softer` | 작업 중 표시 색의 진하기. 기본 `soft`. 이 프로필 탭이 선택되어 있을 때 창의 강조색도 이 값을 따른다. 예전 전체 설정의 같은 이름 키는 읽지 않는다 |
| `copyOnSelect` | `true` | `true` 면 마우스로 선택한 내용을 바로 클립보드에 복사. 기본은 복사하지 않음 |
| `rightClickPaste` | `false` | `false` 면 선택한 내용이 없을 때 우클릭해도 붙여넣지 않음. 기본은 붙여넣음. Claude 처럼 마우스 입력을 직접 받는 프로그램은 우클릭에서 스스로 붙여넣기도 하므로 그 프로필에서는 `false` 로 둔다. 예전 전체 설정의 같은 이름 키는 읽지 않는다 |
| `env` | `object` | 추가할 환경변수 |
| `closeOnExit` | `auto` \| `close` \| `keep` | 프로세스 종료 시 동작. 기본 `auto` 는 정상 종료(코드 0)면 탭을 닫고 오류로 끝나면 화면을 남긴다. `close` 항상 닫기, `keep` 항상 유지 |
| `palette` | `true` | 명령 팔레트(`commandPalette` 키, 기본 `alt+Space`) 사용 여부. 기본은 사용 안 함이며, 이때는 이 프로필에서 앱이 그 키를 쓰지 않고 실행 중인 프로그램에 그대로 전달한다 (`alt+Space` 는 터미널 표준대로 `ESC`+`Space` 로 전달). `true` 면 사용 |
| `quickPalette` | `off` \| `completion` \| `history` \| `open` \| `find` | 빠른 팔레트(`quickPalette` 키, 기본 `ctrl+Space`)로 바로 열 모드. 기본 `off`(사용 안 함)이며 이때는 위와 같이 키를 프로그램에 돌려준다. `find` 는 이미 화면에 있는 단어를 걸러 입력 줄에 넣는다 |

프로필 자체에 관한 키:

| 키 | 타입 | 설명 |
|----|------|------|
| `custom` | `boolean` | 직접 만든 프로필 |
| `name` | `string` | 직접 만든 프로필의 이름 |
| `commandline` | `string` | 직접 만든 프로필이 실행할 명령줄. `%SystemRoot%` 같은 환경변수 사용 가능. **적힌 그대로 실행되므로 출처를 모르는 설정 파일을 쓰지 않는다** |
| `arguments` | `string` | 직접 만든 프로필의 인자. 명령줄이 길 때 나눠 적는 칸이며 `commandline` 뒤에 같은 규칙(따옴표, `%VAR%`)으로 이어 붙어 실행된다 |
| `icon` | `string` | `lucide:Rocket`, `segoe:Wifi`, `family:claude` 형식의 아이콘, 이모지, 또는 이미지 파일 경로 |
| `followTitle` | `boolean` | 프로그램이 터미널 제목(OSC 0/2)으로 보낸 이름을 탭에 표시한다. 기본 `false`. |
| `tabColor` | `string` | 탭 배경색 (`#rrggbb`) |
| `admin` | `boolean` | 관리자 권한의 새 창에서 열기 (UAC) |
| `hidden` | `boolean` | 새 탭 메뉴에서 숨기기 |

#### `profiles.markdown` (마크다운 보기)

마크다운 탭은 파일을 JSON 편집기와 같은 규칙(BOM → UTF-8 → CP949 → Windows-1252)으로 읽어, CP949 로 저장된 문서도 깨지지 않는다.

마크다운 문서 탭의 모양을 정하는 예약된 프로필이다. 새 탭 목록에는 나오지 않고 설정의 "마크다운" 페이지로 바꾼다. 글꼴 크기 키(`fontIncrease`·`fontDecrease`·`fontReset`)는 활성인 그 문서 탭의 크기만 1pt씩 바꾸며 저장하지 않는다(이 프로필의 크기가 시작값). `fontFamily`, `fontSize`, `fontWeight` 는 터미널 프로필과 같은 뜻이지만, 값이 없으면 터미널이 아니라 마크다운 기본값(맑은 고딕 계열, 14, 400)을 쓴다. 문서의 색은 터미널 색 구성표가 아니라 아래 `mdTheme`(문서)과 `codeTheme`(코드 블록)으로 따로 고르며, 설정의 "마크다운" 페이지에서 고른다. `foreground`·`background` 는 `mdTheme` 의 글자색·배경색을 덮어쓰는 값으로 파일에만 쓸 수 있고 설정 화면에는 없다.

| 키 | 타입 | 설명 |
|----|------|------|
| `pinToolbar` | `false` | `false` 면 시작할 때 문서 도구 줄을 숨겨 두고 위쪽에 마우스를 올릴 때만 보인다. 기본은 고정. 탭을 열 때의 시작값이다. 도구 줄의 핀 버튼은 그 탭에서만 바뀌고 설정에 저장하지 않으며, 설정이 바뀌면 그 값으로 다시 맞춘다 |
| `extensions` | `string[]` | 마크다운 미리보기로 여는 파일 확장자(점 없이, 소문자). 기본 `["md", "markdown"]`. 끌어다 놓기·실행 인수·명령 팔레트 Open 에 같이 쓰인다. 설정의 "마크다운" 페이지에서 쉼표로 이어 쓴다 |
| `mdTheme` | 문자열 | 문서의 색 테마(github-markdown-css 의 색). 터미널용 `scheme` 은 마크다운에 쓰이지 않는다(있어도 지워진다). 기본 `github-dark`. 값(설정 화면의 순서): `github-light`, `github-dark`(기본), `github-dark-dimmed`, `github-dark-high-contrast`, `github-light-high-contrast`, `vscode-light`, `material-dark`(후자 둘은 raycon/vscode-markdown-style 의 색). `foreground`·`background` 키로 테마 색을 덮을 수는 있지만 설정 화면에는 없다 |
| `codeTheme` | 문자열 | 코드 블록의 색 테마(highlight.js 기본 테마). 문서 색 테마와는 따로 고른다. 기본 `github-dark`. 값: `github-dark`, `atom-one-dark`, `monokai`, `vs2015`, `nord`, `tokyo-night-dark`(어두움) / `github`, `atom-one-light`, `vs`, `intellij-light`(밝음) |

#### `profiles.json` (JSON 편집 탭)

JSON 파일을 창에 끌어다 놓거나 `family_terminal.exe 파일.json` 으로 열면 편집기 탭(CodeMirror 6)으로 열린다. 모양과 여는 확장자는 예약된 프로필 `profiles.json` 으로 정하며, 새 탭 목록에는 나오지 않고 설정의 "JSON" 페이지로 바꾼다. 글꼴 크기 키(`fontIncrease`·`fontDecrease`·`fontReset`)는 활성인 그 편집기 탭의 크기만 1pt씩 바꾸며 저장하지 않는다(이 프로필의 크기가 시작값). `fontFamily`, `fontSize`, `fontWeight` 는 터미널 프로필과 같은 뜻이며, 값이 없으면 JSON 기본값(`Consolas, D2Coding, Malgun Gothic, monospace`, 14, 400)을 쓴다. 배경·글자·JSON 문법 색(키·문자열·숫자·`true`/`false`·주석)은 아래 `jsonTheme` 으로 고르며, 터미널 색 구성표와는 따로 정한다.

| 키 | 타입 | 설명 |
|----|------|------|
| `extensions` | `string[]` | JSON 편집기로 여는 확장자(점 없이, 소문자). 기본 `["json", "jsonc", "jsonl", "ndjson"]`. 값이 하나인 파일도, 값이 여러 개 이어진 파일(`.jsonl` 등)도 같은 방식으로 연다 |
| `pinToolbar` | `false` | `false` 면 시작할 때 도구 줄을 숨겨 두고 위쪽에 마우스를 올릴 때만 보인다. 기본은 고정. 탭을 열 때의 시작값이다. 도구 줄의 핀 버튼은 그 탭에서만 바뀌고 설정에 저장하지 않으며, 설정이 바뀌면 그 값으로 다시 맞춘다 |
| `tabToSpaces` | `false` | `false` 면 탭 글자를 공백으로 바꾸지 않는다. 기본은 바꾼다: 파일을 열 때와 저장할 때 문서의 탭 글자를 모두 `tabWidth` 칸의 공백으로 바꾸고 Tab 키도 공백을 넣는다. 열면서 바뀐 내용은 저장하지 않은 변경(`●`)으로 표시된다 |
| `tabWidth` | `number` | 탭 하나를 바꿀 공백 수: `2`, `4`, `8` 중 하나. 기본 `2`. 상태줄의 들여쓰기(`Spaces: 2/4/8`, `Tab`)와 같은 값이며, 파일을 열 때의 시작값이다. 상태줄에서 바꾸면 그 탭의 Beautify·Tab 키·저장할 때의 탭 변환이 따른다 |
| `trimEnd` | `false` | `false` 면 파일 끝을 그대로 둔다. 기본은 열 때와 저장할 때 파일 맨 끝의 공백·탭·빈 줄·줄바꿈을 모두 지운다(Windows/Linux 줄 끝 차이로 생기는 불필요한 변경을 막는다) |
| `jsonTheme` | 문자열 | 편집기의 색 테마(VS Code 테마 파일의 JSON 토큰 색, vendor/vscode-themes 참고). 터미널용 `scheme`·`foreground`·`background`·`selectionBackground` 는 JSON 에 쓰이지 않는다(있어도 지워진다). 기본 `vscode-2026-dark`. 값: `vscode-2026-dark`(기본, VS Code 의 새 기본 "VS Code Dark"), `vscode-dark`(Dark+), `github-dark`, `one-dark-pro`, `monokai`(어두움) / `vscode-light`, `github-light`, `solarized-light`(밝음) |

같은 확장자가 마크다운 목록에도 있으면 마크다운이 이긴다. 이 목록에 없는 확장자(`.txt` 등)는 열지 않는다.

- 도구 줄은 `[핀] [저장] ……… [접기] | [Beautify · Minify] [찾기]` 순서다. 찾기는 마크다운과 같은 검색 상자(대소문자·단어·정규식, 옵션은 탭마다 따로이며 저장하지 않는다. 새 탭은 모두 꺼진 상태로 시작한다)이며 `Ctrl+F` 로 이동한다. 일치하는 곳은 편집기에 칠해 보이고 Enter/Shift+Enter 로 오간다.
- 저장은 `Ctrl+S` 또는 도구 줄의 "저장". 저장하지 않은 변경이 있으면 탭 이름 뒤에 `●` 가 붙고, 탭이나 창을 닫을 때 "변경 내용을 … 에 저장하시겠습니까?"를 묻는다(**저장** 은 저장한 뒤 닫고, 저장하지 못하면 닫지 않는다 / **저장 안 함** 은 그냥 닫는다 / Esc·바깥 클릭은 취소). 확인창은 운영체제 창이 아니라 앱 테마로 직접 그린 창이다. 인코딩은 BOM → UTF-8 → CP949 → Latin-1 순으로 판별해 열고, 저장할 때 같은 인코딩·줄 끝(CRLF/LF)·BOM 으로 되돌린다.
- 상태줄에서 저장할 인코딩(UTF-8, UTF-16 LE/BE, CP949, ASCII, Shift_JIS, GBK, Big5, Latin-1)과 줄 끝(LF/CRLF, Linux 용은 LF)을 바꾸고, "다시 열기…"로 다른 인코딩으로 다시 읽을 수 있다. 고른 인코딩으로 표현할 수 없는 글자가 있으면 묻는다(ASCII 는 JSON 이면 문자열 안은 `\uXXXX`, 그 밖은 `?`; 다른 인코딩은 UTF-8 로 저장할지 묻는다).
- 200MB 까지 열 수 있다. 50MB 를 넘으면 문법 분석·접기를 끄고 열며(편집·찾기·저장·정리·줄이기는 그대로), 상태줄에 "큰 파일"로 표시한다.
- 접기: 모두 접기/펴기, "N단계부터 접기". `{}` `[]` 단위로 접는다.
- JSON: Beautify 로 펼쳐 문제를 보고 Minify 로 되돌리는 순서로 쓴다. Beautify·Minify 의 계산은 화면과 따로 도는 작업 스레드에서 하므로 큰 파일에서도 창 이동·탭 전환이 되고, 작업 중 아이콘이 탭과 편집기에 보인다(편집기는 `busyStyle` 기본값)(결과를 편집기에 넣는 마지막 순간만 잠깐 멈출 수 있다). Beautify·Minify 는 토글 버튼 하나다. 처음(파일을 다시 읽은 뒤도 같다)에는 꺼진 Beautify 아이콘이고, 누르면 Beautify 가 되어 켜진 색이 된다. 이 상태에서 누르면 Minify(아이콘도 바뀐다), 다시 누르면 Beautify 로 오간다. 마우스를 올리면 지금 모양과 다음 동작을 알려 준다. "Beautify"(줄바꿈·들여쓰기 2칸/4칸/탭으로 펼침, 주석은 그대로), "Minify"(줄바꿈·공백·주석을 지워 한 줄로. 주석이 있으면 먼저 묻는다), 문법 오류가 있으면 아래 줄에 알린다.
- 파일에 JSON 값이 여러 개 이어져 있으면(`.jsonl`, `.ndjson` 등. 값이 하나뿐인지 여러 개인지는 파일 내용으로 가린다) 레코드(바깥 괄호가 닫힐 때까지)마다 적용한다. Beautify 는 레코드마다 펼쳐 빈 줄로 나누고, Minify 는 레코드를 한 줄에 하나로 되돌린다(레코드 사이의 주석은 지워진다). 문법 오류는 레코드가 시작하는 줄로 알린다. 50MB 를 넘으면 위와 같이 문법 색·접기·실시간 검사는 끈다.
- 열려 있는 파일이 밖에서 바뀌면, 저장하지 않은 변경이 없을 때는 자동으로 다시 읽고, 있으면 "디스크 내용으로 다시 읽기/내 내용 유지"를 묻는다.
- 라이브러리는 `terminal/vendor/codemirror`, `terminal/vendor/jsonc-parser` 에 묶어 두었다(`VENDOR.md` 참고).

#### 링크 (`links`)

터미널 출력에서 웹 주소와 파일·폴더 경로를 찾아 링크로 만든다. 경로는 `C:\...`, `\\서버\...`, 따옴표로 감싼 경로, 공백이 들어간 경로(실제로 있는 파일인 가장 긴 것을 고른다), 줄이 꺾인 경로를 인식하고, 뒤에 붙은 `:12`, `:12:3`(줄, 줄:칸)은 링크 글자에 포함하고, 열 때는 경로만 넘긴다. 자체 실행으로 편집 탭을 열면 그 줄·칸으로 커서를 옮기고 화면 가운데에 보여 주며(이미 열려 있는 탭을 다시 클릭해도 이동), 마크다운 보기 탭은 줄번호를 무시한다. 이 PC 에 없는 경로(Linux·WSL 경로 포함)는 링크로 만들지 않는다. 규칙에 맞는 파일만 링크가 되고, 규칙이 없는 파일(예: `.exe`)은 링크가 되지 않는다.

| 키 | 값 | 기본값 | 설명 |
|----|----|--------|------|
| `trigger` | `click` \| `ctrl` \| `alt` | `ctrl` | 링크를 여는 방법(클릭, Ctrl+클릭, Alt+클릭). 웹 주소와 파일 경로에 모두 적용 |
| `web.pattern` | `string` | `https?://[^\s"'<>)]+` | 웹 주소를 찾는 정규식 (대소문자 구분 안 함). 잘못된 정규식은 저장되지 않는다 |
| `web.action` | `system` \| `user` \| `none` | `system` | 웹 주소 동작. `system` 은 기본 브라우저 |
| `web.program` | `string` | `""` | `action` 이 `user` 일 때 실행할 명령줄 |
| `folder.action`, `folder.program` | 위와 같음 | `none` | 경로가 폴더일 때의 동작 |
| `exe.pattern` | `string` | `*.exe, *.bat, *.cmd, *.com, *.ps1, *.msi, *.vbs, *.js, *.scr, *.lnk` | 실행 파일 확장자 패턴(파일 이름 모드, 쉼표로 구분). 이 줄은 `rules` 보다 먼저 적용된다 |
| `exe.action` | `system` \| `confirm` \| `none` | `none` | 실행 파일 동작. `none` 은 링크로 만들지 않고(`rules` 에 맞아도), `confirm` 은 경로를 보여 주는 확인창에서 `실행` 을 눌러야 열며, `system` 은 확인 없이 연다 |
| `rules` | `{ id, name, pattern, mode, action, program }[]` | 마크다운·JSON·이미지·로그 | 파일 규칙 목록. 위쪽 규칙이 먼저 적용된다 |

규칙 항목: `mode` 가 `name` 이면 `pattern` 은 쉼표로 구분한 파일 이름 패턴(`*.md, *.ts`, `*` 는 아무 글자, `?` 는 한 글자)이고, `regex` 이면 줄번호가 붙은 글자까지 포함한 전체 경로에 정규식을 적용한다(대소문자 구분 안 함). `action` 은 `system`(Windows 기본 프로그램), `self`(자체 실행), `user`(`program` 의 명령줄), `none`(링크로 만들지 않음). `self` 는 클릭한 터미널 창에 새 탭으로 열며, 마크다운 확장자 목록은 보기 탭으로, 그 밖은 편집 탭으로 연다(편집 탭은 JSON 확장자 목록에 있는 파일만 열린다). `id` 가 `markdown`·`json` 인 규칙의 `pattern` 은 저장하지 않고 `profiles.markdown.extensions`·`profiles.json.extensions` 목록을 그대로 쓴다(여기서 고치면 그 목록이 바뀐다). `program` 에서 `%1` 은 클릭한 경로로 바뀌고, `%1` 이 없으면 경로를 맨 뒤 인수로 붙인다.

#### 명령 팔레트 Open

`Open` 은 입력한 경로의 폴더 한 곳(하위는 훑지 않는다)에서 하위 폴더와 열 수 있는 파일(설정의 `profiles.markdown.extensions`·`profiles.json.extensions` 목록, 기본 `.md` `.markdown` `.json` `.jsonc` `.jsonl` `.ndjson`)만 보여 준다. `c:\` 를 입력하면 `C:\` 바로 아래를, `c:\workspace` 처럼 있는 폴더를 쓰면 그 안을, 폴더가 아닌 이름(`c:\wor`)은 상위 폴더에서 그 글자로 시작하는 것만 보여 준다. 아무것도 입력하지 않으면 터미널의 현재 폴더, 상대 경로(`.\` `..\` `src\`)는 현재 폴더 기준이다. 폴더가 먼저(이름순), 파일은 최근 수정 순이며 300개까지 보인다. 방향키로 고르고 `Tab` 으로 이름을 채우고, `Enter` 는 파일이면 열고 폴더면 그 안으로 들어간다.

"컴퓨터 시작 시 실행"은 이 파일이 아니라 Windows 시작 프로그램 등록으로 저장된다.

---

## 개발 환경 설치

Windows 10/11 기준. 아래를 순서대로 설치한다.

| 도구 | 버전 | 용도 |
|------|------|------|
| [Git](https://git-scm.com/download/win) | 최신 | 소스 받기, 태그 푸시 |
| [Node.js](https://nodejs.org/) | 22 LTS 이상 (CI는 22) | React/Vite 프론트엔드 빌드, `npm` |
| [Rust](https://rustup.rs/) (`rustup`) | stable (`x86_64-pc-windows-msvc`) | Tauri 백엔드 빌드 |
| [Visual Studio Build Tools](https://visualstudio.microsoft.com/visual-cpp-build-tools/) | 2022 | Rust MSVC 링커. **"C++를 사용한 데스크톱 개발"** 워크로드 선택 (Windows SDK 포함) |
| [WebView2 런타임](https://developer.microsoft.com/microsoft-edge/webview2/) | 최신 | Tauri 창 렌더링. Windows 11 에는 기본 설치됨 |

Tauri CLI(`@tauri-apps/cli`)는 각 앱의 `devDependencies` 에 들어 있으므로 따로 설치하지 않는다.

### 설치 확인

```bash
git --version
node --version     # v22 이상
rustc --version
cargo --version
```

### Rust 설치 후 환경 설정

1. **rustup-init.exe** 실행 시 기본 옵션(1번)으로 설치하면 `%USERPROFILE%\.cargo\bin` 이 사용자 `PATH` 에 자동 등록된다. 설치 후 **터미널(VS Code 포함)을 새로 열어야** `cargo`/`rustc` 가 인식된다.
2. 기본 툴체인을 MSVC stable 로 맞춘다 (GNU 툴체인이면 Tauri 빌드가 실패한다).
   ```bash
   rustup default stable-x86_64-pc-windows-msvc
   rustup show        # "Default host: x86_64-pc-windows-msvc", active toolchain: stable 확인
   ```
3. (선택) 설치 위치를 바꾸려면 **설치 전에** 사용자 환경변수 `RUSTUP_HOME`, `CARGO_HOME` 을 지정하고, `PATH` 에 `%CARGO_HOME%\bin` 을 추가한다. 예: `RUSTUP_HOME=C:\DEV\rustup`, `CARGO_HOME=C:\DEV\cargo`
4. 첫 빌드는 crate 다운로드/컴파일 때문에 수 분 걸린다. 이후에는 `src-tauri/target/` 캐시를 쓴다.

문제 해결:

| 증상 | 확인 |
|------|------|
| `linker 'link.exe' not found` | Build Tools 의 "C++를 사용한 데스크톱 개발" 워크로드 미설치. 설치 후 터미널 재시작 |
| `link.exe` 가 Git 것으로 실행됨 (`extra operand` 오류) | `PATH` 에 `Git\usr\bin` 이 MSVC 보다 앞에 있는지 확인하고 제거/뒤로 이동 |
| `cargo: command not found` | 터미널 재시작, `PATH` 에 `<CARGO_HOME>\bin` 포함 여부 확인 |

### 의존성 설치

앱마다 따로 설치한다.

```bash
cd media      && npm ci
cd ../bulletin   && npm ci
cd ../foldersize && npm ci
```

### 실행에 필요한 것

- `bulletin-settings.json` — 빌드된 exe 옆에 둔다 (위 [bulletin-settings.json](#bulletin-settingsjson) 참고). `hub.supabase.*` 는 `bulletin` 에만 필요하다.
- `media` 의 외부 도구(`yt-dlp`, `ffmpeg`, `ffprobe`, `mp3val`)는 **직접 설치하지 않는다.** 앱 시작 시 `media-settings.json` 의 `media.bins` 에 적힌 URL 에서 `Data\media\` 폴더로 자동 다운로드되므로 인터넷 연결만 있으면 된다.

---

## 개발 명령

```bash
# bulletin
cd bulletin
npm run dev:web    # UI 미리보기 — http://localhost:5174
npm run typecheck  # 타입 검사
npm run build:win  # Windows 빌드 → dist/win-unpacked/

# media
cd media
npm run dev:web    # UI 미리보기 — http://localhost:5173
npm run typecheck  # 타입 검사
npm run build:win  # Windows 빌드 → dist/win-unpacked/
```
