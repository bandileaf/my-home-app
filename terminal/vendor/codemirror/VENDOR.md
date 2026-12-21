# CodeMirror 6 (+ jsonc-parser)

텍스트·JSON 편집기 탭(`src-ui/editor`)이 쓴다. 패키지를 따로 설치하지 않고, 필요한 부분만 esbuild 로 하나의 ESM 파일로 묶어 둔다.

- `codemirror.esm.js` : `entry.js` 에 적은 export 만 묶은 결과 (버전은 `VERSION`)
- `codemirror.esm.d.ts` : 쓰는 부분만 선언한 최소 타입
- `../jsonc-parser/jsonc-parser.esm.js` : 주석이 있는 JSON(JSONC)을 읽고 정리할 때 쓴다 (MIT)

## 다시 묶는 법 / 올리는 법
1. 빈 폴더에서 `npm install @codemirror/state @codemirror/view @codemirror/commands @codemirror/language @codemirror/search @codemirror/lang-json @lezer/highlight jsonc-parser esbuild`
2. 이 폴더의 `entry.js`, `build.mjs` 를 그 폴더에 복사하고 `node build.mjs`
3. 만들어진 `codemirror.esm.js` 를 이 폴더에, `jsonc-parser.esm.js` 를 `../jsonc-parser/` 에 복사하고 `VERSION` 을 고친다
4. 새로 쓰는 API 가 있으면 `entry.js` 의 export 와 `codemirror.esm.d.ts` 에 더한다
