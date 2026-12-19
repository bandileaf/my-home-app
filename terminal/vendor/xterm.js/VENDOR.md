# vendor/xterm.js

- 원본: https://github.com/xtermjs/xterm.js
- 태그: `6.0.0` (commit `f447274f430fd22513f6adbf9862d19524471c04`), MIT (`LICENSE`)
- 가져온 것: `src/`(headless, `*.test.ts` 제외), `css/`, `typings/`, addon `fit` / `search` / `web-links` / `webgl` 의 `src/`(`*.test.ts` 제외), `typings/`
- npm 패키지를 쓰지 않는다. `vite.config.ts` 의 alias 로 이 소스를 직접 빌드하므로 여기를 고치면 바로 반영된다.
- 타입 검사는 `typings/*.d.ts` 기준이다 (`tsconfig.json` 의 `paths`). vendor 소스 자체는 `tsc` 대상이 아니다.
- 수정한 곳: `addons/addon-webgl/src/CustomGlyphs.ts` 의 음영 문자(░ ▒ ▓) 패턴을 VS Code 가 쓰는 6.1.0-beta 의 정의로 바꿨다. 6.0.0 원본은 ░ 의 점 밀도가 절반(12.5%)이라 흐릿하게 보인다.
- 수정한 곳 2: 음영 문자 패턴이 칸 경계에서 이어지도록 `CellColorResolver.ts`(칸 위치 홀짝을 variantOffset 에 기록), `TextureAtlas.ts`, `CustomGlyphs.ts`(패턴을 1px 밀기)를 VS Code 6.1 방식으로 고쳤다. 칸 너비가 홀수 픽셀일 때 `##` 이음매가 생기던 문제 해결.
