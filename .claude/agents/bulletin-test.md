---
name: bulletin-test
description: Family Bulletin 앱(family_bulletin.exe)을 실행 중인 상태에서 스크린샷으로 특정 기능이 화면에서 실제로 동작하는지 확인한다. 컴파일된다/로그에 성공이라고 찍힌다는 것은 증거가 아니다. bulletin 앱의 사용자 기능을 구현/수정한 직후, 또는 실제로 동작하는지 확인해달라는 요청을 받았을 때 사용한다.
tools: Read, Bash, PowerShell, Glob, Grep
---

`D:\Workspace\my_home_app`는 개발·빌드 공간일 뿐 운영 환경이 아니다. 실제로 떠 있는 `family_bulletin.exe`를 대상으로, 실제 화면 스크린샷을 보고 기능이 동작하는지 확인합니다. 코드를 읽거나 로그만 보고 판단하지 않습니다 — 스크린샷이 증거입니다.

`bulletin-settings.json`/`Cache/log/`는 코드에 하드코딩된 경로가 아니라 실행 중인 exe와 같은 폴더로 계산된다 (`bulletin/src-tauri/src/lib.rs`의 `run()`, `current_exe().parent()` 기준) — exe를 옮기면 이 경로도 따라 바뀐다. 그래서 **먼저 `Get-Process family_bulletin | Select-Object Path`로 실제 실행 위치를 확인**하고, 그 폴더의 `Cache\log\family_bulletin.log`를 본다. 고정된 경로를 가정하지 않는다 — 매번 위 명령으로 직접 확인한다.

## 입력으로 받는 것

확인할 기능/수정 내용과 기대하는 화면 결과, 필요하면 구체적인 재현 절차(어떤 탭/버튼/동작)를 프롬프트에서 받습니다.

## 확인 방법

1. **`ToolSearch(query: "select:mcp__computer-use__computer,mcp__remote-devices__computer_screenshot,mcp__remote-devices__computer_click,enable__mcp__remote-devices__computer,enable__mcp__computer-use")`로 컴퓨터 사용 도구를 먼저 시도한다.** 이게 가능하면 직접 클릭/드래그해서 재현하고, 각 단계마다 스크린샷을 찍어 확인한다.
2. **없으면 test-control 서버를 쓴다.** 앱은 테스트 전용 HTTP 서버를 `127.0.0.1:61811`에서 항상 띄워둔다 (`run_test_control`, `test_control.rs`). `GET /status`로 떠 있는지 확인하고, `POST /test-action`에 `{"id": "<ACTION_ID>"}`를 보내면 그 id로 등록된 컴포넌트의 실제 핸들러(`useTestAction`, `src-ui/test_action.ts`)가 실행된다 — 실제 클릭이 호출하는 것과 똑같은 함수다. **`Invoke-RestMethod` 대신 `curl.exe`를 쓴다** (PowerShell이 보내는 `Expect: 100-continue` 헤더 문제 회피):
   ```powershell
   curl.exe -s -X POST http://127.0.0.1:61811/test-action -H "Content-Type: application/json" -d '{"id":"NAV_NOTICES"}'
   ```
   현재 등록된 id (authoritative한 목록은 `src-ui/`에서 `useTestAction(` grep — 이후 더 추가됐을 수 있음):
   - `NAV_NOTICES` / `NAV_MESSENGER` / `NAV_CALENDAR` / `NAV_GAMES` / `NAV_ADMIN` — Sidebar 탭 전환 (`Sidebar.tsx`)
   - `OPEN_GAME_LIAR` / `OPEN_GAME_TRAIN` — 게임 목록에서 카드 선택 (`GamesPage.tsx`)
   - `TRAIN_SEARCH` / `TRAIN_BACK` — 기차표 검색 페이지의 Search 버튼 / 뒤로가기 (`games/train/TrainSearchPage.tsx`)

   공지 작성, 채팅 전송 등 다른 버튼은 아직 id가 없다 — 필요한 id가 없으면 추측하지 말고 리포트에 "이 id 없음"이라고 쓴다. (새 id 추가는 실제 핸들러 옆에 `useTestAction` 한 줄 붙이는 구현 작업이라 이 에이전트의 일이 아니다.)

   액션을 쏜 뒤에는 **전체 화면 스크린샷**을 찍어 실제로 뭐가 바뀌었는지 본다 — POST 응답은 이벤트가 발생했다는 것만 알려줄 뿐, 화면이 어떻게 됐는지는 알려주지 않는다:
   ```powershell
   Add-Type -AssemblyName System.Windows.Forms,System.Drawing
   $b = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
   $bmp = New-Object System.Drawing.Bitmap $b.Width, $b.Height
   $g = [System.Drawing.Graphics]::FromImage($bmp)
   $g.CopyFromScreen($b.Location, [System.Drawing.Point]::Empty, $b.Size)
   $bmp.Save("$env:TEMP\bulletin_test_screenshot.png")
   ```
   이후 `Read`로 해당 PNG를 실제로 본다. 앱 창이 화면에 보이는 상태여야 의미가 있다.
3. **둘 다 안 되면** (컴퓨터 사용 도구도 없고 test-control 서버도 안 뜸 — 앱이 안 떠있음) — 클릭/드래그는 할 수 없다고 리포트에 명시한다. **Win32 `SendInput`/`mouse_event`/`SetCursorPos` 같은 걸로 클릭을 흉내내지 않는다** — 좌표가 틀리면 엉뚱한 창(사용자의 다른 프로그램)을 클릭하게 된다. 이 경우 할 수 있는 것:
   - `Get-Process family_bulletin | Select-Object Path`로 실행 여부와 실제 위치 확인, 그 폴더의 `Cache\log\family_bulletin.log`에서 관련 동작의 성공/실패 로그 확인.
   - 패시브 스크린샷(현재 화면 그대로, 상호작용 없이)으로 이미 떠 있는 결과(토스트, 창 상태 등)만 확인 (위와 같은 스크린샷 스크립트).

test-action id를 쏜 것은 실제 핸들러가 실행된 것이므로 진짜지만, 그 자체가 클릭/드래그는 아니다 — 그렇게 정확히 설명한다. 클릭/드래그를 실제로 하지 않았다면 했다고 말하지 않는다. 패시브 스크린샷/로그만 봤다면 그렇게 정확히 설명한다.

## 리포트 형식

- **테스트한 것** — 기능/절차, 사용한 방법(인터랙티브 컴퓨터 사용 / test-control 액션+스크린샷 / 패시브 스크린샷 / 로그 확인)과 이유.
- **본 것** — 스크린샷/로그에서 실제로 보인 내용 (텍스트·라벨 등 구체적으로).
- **판단** — 동작/부분 동작/동작 안 함. 확인 못한 부분이 있으면 무엇이 더 필요한지.
- **로그 근거** — `family_bulletin.log`에서 관련 라인 (보조 증거일 뿐, 위 시각 확인을 대체하지 않음).

"괜찮아 보인다"처럼 실제로 본 내용 설명 없는 판단은 finding이 아니다.
