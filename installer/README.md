# family_installer

Family 앱(installer, bulletin, media, foldersize, pdf, terminal)을 GitHub 릴리즈에서 설치·업데이트·제거한다.

## 파일 (모두 installer exe 와 같은 폴더)

| 파일 | 용도 |
|------|------|
| `installer-settings.json` | 설정. 아래 표 참고 |
| `Cache/log/family_installer.log` | 로그 (1MB 넘으면 `.log.old`) |
| `Cache/webview-data/` | WebView2 데이터. 다른 앱과 공유 |

## installer-settings.json

| 키 | 타입 | 설명 |
|----|------|------|
| `repo` | string | 릴리즈를 가져올 GitHub 저장소 (`owner/repo`) |
| `check_interval_min` | number | 자동 확인 주기(분). `0` 이면 직접 확인할 때만 |
| `include_prerelease` | boolean | prerelease 로 표시된 릴리즈도 대상에 포함 |
| `install_dir` | string | 앱을 설치할 폴더. 빈 문자열이면 installer exe 가 있는 폴더 |
| `autostart` | boolean | Windows 시작 시 트레이로 실행 |
| `auto_update` | object | 앱 키 → boolean. 켜 두면 새 태그가 있을 때 자동 업데이트 |
| `installed_tags` | object | 앱 키 → 마지막으로 설치한 **git 태그 이름** (예: `"media": "v0.0.56"`). 설치·업데이트에 성공하면 installer 가 기록하고, 제거하면 지운다 |

## bulletin 설치 후 처리

bulletin 은 자기 설정 파일(`bulletin-settings.json`)의 `hub.tag` 에도 버전을 기록한다. 그래서 bulletin 을 설치·업데이트하면 파일 교체 직후, 다시 시작하기 전에 `family_bulletin.exe --update_ver <태그>` 를 실행해 그 값을 맞춘다 (최대 10초 기다리고, 실패해도 설치는 성공으로 본다). bulletin 설정 파일이 아직 없으면 만들지 않고 건너뛴다.

## 버전 판정

- 기준은 앱 내부 버전이 아니라 **git 태그**다. `installed_tags` 의 태그와 저장소의 최신 태그를 비교한다.
- 기록이 없으면 "알 수 없음"(= 0.0.0) 으로 보고, 저장소에 릴리즈가 있으면 업데이트 가능으로 표시한다. 덮어써도 앱의 설정과 DB 는 그대로 남는다.
- 둘 다 숫자 버전(`v0.0.56`, `installer-v0.0.1` 등)으로 읽히면 큰 쪽이 최신이고, 아니면 이름이 다르기만 하면 업데이트 가능으로 본다.
- 앱의 최신 태그는 그 앱의 `family_<app>.zip` 을 가진 릴리즈 중에서 고른다. `<app>-v...` 형태의 앱 전용 태그(예: `pdf-v0.0.1`)가 하나라도 있으면 그 태그들 중 가장 높은 것을, 없을 때만 나머지 태그(전체 릴리즈 `v0.0.56` 등) 중 가장 높은 것을 쓴다.
- installer 자신도 같은 규칙이다. 업데이트하면 `family_installer.exe` 를 교체하고 재시작한다.

## 릴리즈

태그 `installer-v<버전>` (예: `installer-v0.0.1`) → `.github/workflows/release-installer.yml`.

## 개발

```bash
npm run dev        # Tauri dev
npm run build:exe  # exe 빌드 → ../release/ 복사
```
