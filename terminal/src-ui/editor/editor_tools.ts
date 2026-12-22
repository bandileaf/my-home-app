import { Decoration, EditorView, MatchDecorator, ViewPlugin, foldable, foldEffect, foldService, unfoldAll, type DecorationSet, type EditorState, type ViewUpdate } from 'codemirror'

export type { Indent } from './json_tools'

// JSON 문법 색칠은 주석을 모른다. JSONC 의 // 와 한 줄짜리 /* */ 주석에 색을 입힌다 (문자열 안의 // 는 건너뛴다)
const comment_mark = Decoration.mark({ class: 'ed-comment' })
const comment_matcher = new MatchDecorator({
  regexp: /"(?:[^"\\\n]|\\.)*"|\/\/.*|\/\*.*?\*\//g,
  decoration: match => match[0].startsWith('"') ? null : comment_mark,
})
export const jsonc_comments = ViewPlugin.fromClass(class {
  decorations: DecorationSet
  constructor(view: EditorView) { this.decorations = comment_matcher.createDeco(view) }
  update(update: ViewUpdate) { this.decorations = comment_matcher.updateDeco(update, this.decorations) }
}, { decorations: plugin => plugin.decorations })

// .jsonl/.ndjson 용 접기: 줄 끝의 { 나 [ 부터 짝이 되는 닫는 괄호 앞까지를 접는다. JSON 파일의 접기({…})와 같은 모양이다.
// 문법 분석기는 값이 여러 개 이어진 문서를 다루지 못해서 괄호를 직접 센다 (문자열은 한 줄 안에 있으므로 줄마다 따로 건너뛴다)
export const bracket_fold = foldService.of((state: EditorState, from: number) => {
  const line = state.doc.lineAt(from)
  const open = line.text.trimEnd()
  if (!open.endsWith('{') && !open.endsWith('[')) return null
  const start = line.from + open.length
  let depth = 0
  for (let n = line.number; n <= state.doc.lines; n++) {
    const text = state.doc.line(n).text
    let quoted = false
    for (let i = n === line.number ? open.length - 1 : 0; i < text.length; i++) {
      const c = text[i]
      if (quoted) { if (c === '\\') i++; else if (c === '"') quoted = false }
      else if (c === '"') quoted = true
      else if (c === '{' || c === '[') depth++
      else if (c === '}' || c === ']') { depth--; if (depth === 0) return n === line.number ? null : { from: start, to: state.doc.line(n).from + i } }
    }
  }
  return null
})

// 가장 바깥을 0단계로 보고, level 단계부터 안쪽 덩어리를 모두 접는다 (펼친 채로 두는 것은 level 미만)
export function fold_to_level(view: EditorView, level: number) {
  const { state } = view
  const ends: number[] = []
  const effects: unknown[] = []
  for (let n = 1; n <= state.doc.lines; n++) {
    const line = state.doc.line(n)
    while (ends.length && ends[ends.length - 1] < line.from) ends.pop()
    const range = foldable(state, line.from, line.to)
    if (!range) continue
    if (ends.length >= level) effects.push(foldEffect.of(range))
    ends.push(range.to)
  }
  unfoldAll(view)
  if (effects.length) view.dispatch({ effects })
}

// 줄 바꿈·들여쓰기·문법 검사는 화면 스레드를 막지 않도록 json_worker 에서 돌린다. 계산 함수는 json_tools.ts 에 있다
export { check_json, format_json, has_comment, minify_json, split_records } from './json_tools'

// 열 때·저장할 때 문서를 다듬는다: 탭 글자를 공백으로 바꾸고(tab_spaces 가 0 이면 그대로), 파일 끝의 공백·탭·빈 줄·줄바꿈을 지운다.
// 끝에서부터 한 글자씩 세어 지운다 (정규식 \s+$ 는 공백이 긴 큰 파일에서 크기의 제곱으로 느려질 수 있다)
export function tidy_text(text: string, tab_spaces: number, trim_end: boolean): string {
  let out = tab_spaces > 0 && text.includes('\t') ? text.split('\t').join(' '.repeat(tab_spaces)) : text
  if (trim_end) {
    let end = out.length
    while (end > 0 && /\s/.test(out[end - 1])) end--
    if (end !== out.length) out = out.slice(0, end)
  }
  return out
}
