// 필요한 부분만 선언한 최소 타입. 전체 타입은 highlight.js 패키지의 types/index.d.ts 에 있다.
declare const hljs: {
  getLanguage(name: string): unknown
  highlight(code: string, options: { language: string; ignoreIllegals?: boolean }): { value: string }
  highlightAuto(code: string): { value: string }
}
export default hljs
